import Anthropic from "@anthropic-ai/sdk";
import { listAssets, saveAsset, type Asset } from "@/pipeline/assets";
import type { Episode } from "@/pipeline/episodes";
import { musicGuidance } from "@/pipeline/music/guidance";
import { fullPrompt, PROMPT_SUFFIX, writeImagePrompts } from "@/pipeline/music/image-prompts";
import { musicSegment } from "@/pipeline/music/rules";
import { planSections, sceneCount, sceneImages, type ImagePlan, type MusicScene } from "@/pipeline/music/scenes";
import { getMusicTrack, saveImagePlan } from "@/pipeline/music/track";
import { readAnthropicKey } from "@/pipeline/providers/anthropic";
import { createSender, type SendMessage } from "@/pipeline/script/generate";
import { DEFAULT_ASSIST_MODEL } from "@/pipeline/script/model";
import { getSettings } from "@/pipeline/settings";
import {
  characterRefs,
  currentModels,
  defaultRenderDeps,
  generateToBlob,
  usdLabel,
  type RenderStepDeps,
} from "@/pipeline/steps/render";
import { activeCharacter, characterMeta, characterPrompt } from "@/pipeline/character";
import { getChannel } from "@/pipeline/channels";
import { meterClaude, recordUsage } from "@/pipeline/usage";

// 하박 이미지 만들기(음악형의 render 단계). Gemini 이미지(장당 약 $0.05)와 Claude(프롬프트, $0.01 미만)를 쓴다.
//   1. 구성이 없으면: 구간을 가사 줄 경계로 2~3 장면으로 나누고(music/scenes.ts) Claude 가 장면별 프롬프트를 쓴다.
//   2. 지금 구성에서 이미지가 없는 장면만 만든다(다시 만들기로 밀어낸 장면 포함). 끝난 장면은 저장하고, 다시 시도하면 나머지만.

export interface MusicImageDeps extends RenderStepDeps {
  send: SendMessage;
}

export function defaultMusicImageDeps(): MusicImageDeps {
  return { ...defaultRenderDeps(), send: createSender(new Anthropic({ apiKey: readAnthropicKey() })) };
}

export async function runMusicImagesStep(
  episode: Episode,
  options: { progress?: (text: string) => Promise<void>; deps?: MusicImageDeps } = {},
): Promise<{ created: number; costUsd: number }> {
  const progress = options.progress ?? (async () => {});
  const track = await getMusicTrack(episode.id);
  if (!track?.lyricLines?.length) throw new Error("가사 줄 시각이 없습니다. 가사를 먼저 맞추고 확정하세요.");
  const segment = musicSegment(track);
  const assets = await listAssets(episode.id, "image");

  let plan = track.imagePlan;
  const missing = plan
    ? plan.scenes.filter((scene) => !sceneImages(assets, plan!.version).has(scene.no))
    : Array.from({ length: sceneCount(segment.seconds) });
  if (!missing.length) {
    await progress("모든 장면 이미지가 이미 있습니다");
    return { created: 0, costUsd: 0 };
  }

  const [settings, models] = await Promise.all([getSettings(), currentModels()]);
  const modelId = models.image;
  // 채널 대표 캐릭터: 켜져 있고 참고 이미지가 있으면, 캐릭터 장면을 참고 이미지로 만든다. 없으면 기존대로.
  const character = characterRefs(activeCharacter((await getChannel(episode.channel))?.character));

  const deps = options.deps ?? defaultMusicImageDeps();
  if (!plan) {
    const sections = planSections(track.lyricLines, segment);
    const model = settings.assistModel || DEFAULT_ASSIST_MODEL;
    await progress(`장면 ${sections.length}개로 나누고 이미지 프롬프트 쓰는 중 (${model})`);
    const written = await writeImagePrompts(
      {
        title: episode.topic,
        concept: episode.outline,
        scenes: sections,
        ...(await musicGuidance(episode)),
        previousPrompts: previousPrompts(assets),
        character: character ? { name: character.name, description: character.description, imageNotes: character.imageNotes } : null,
      },
      { model, send: meterClaude(deps.send, { kind: "music_prompts", episodeId: episode.id, channel: episode.channel }) },
    );
    const versions = assets.map((asset) => Number(asset.meta.planVersion)).filter(Number.isFinite);
    plan = {
      version: Math.max(0, ...versions) + 1,
      style: written.style,
      scenes: sections.map((section, i) => ({
        no: section.no,
        start: section.start,
        end: section.end,
        prompt: written.prompts[i],
        character: written.characters[i],
      })),
      costUsd: written.costUsd,
    } satisfies ImagePlan;
    await saveImagePlan(episode.id, plan);
  }
  const current = plan;
  const done = sceneImages(assets, current.version);
  const todo = current.scenes.filter((scene) => !done.has(scene.no));

  let finished = current.scenes.length - todo.length;
  let spent = 0;
  await progress(`이미지 ${todo.map((scene) => scene.no).join("·")}번 만드는 중`);
  const makeScene = async (scene: MusicScene) => {
    const prompt = fullPrompt(scene.prompt, current.style);
    const withRef = scene.character === true && character !== null;
    const made = await generateToBlob(deps, {
      kind: "image",
      modelId,
      params: withRef
        ? { prompt: characterPrompt(prompt, character), aspect_ratio: "9:16", image_urls: character.imageUrls }
        : { prompt, aspect_ratio: "9:16" },
      pathname: `music/${episode.id}/scene-${scene.no}.jpg`,
    });
    await saveAsset({
      episodeId: episode.id,
      kind: "image",
      sceneNo: scene.no,
      model: modelId,
      credits: 0,
      url: made.url,
      meta: {
        planVersion: current.version,
        prompt,
        costUsd: made.costUsd,
        ...(withRef ? characterMeta(character) : {}),
      },
    });
    await recordUsage({
      kind: "music_image",
      provider: "gemini",
      model: modelId,
      episodeId: episode.id,
      channel: episode.channel,
      units: made.units,
      usd: made.costUsd,
    });
    finished++;
    spent += made.costUsd;
    await progress(`이미지 ${finished}/${current.scenes.length} 완료 · ${usdLabel(spent)}`);
  };
  const results = await Promise.allSettled(todo.map(makeScene));
  const failed = results.flatMap((result, i) =>
    result.status === "rejected"
      ? [`${todo[i].no}번: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`]
      : [],
  );
  if (failed.length) {
    throw new Error(
      `이미지 ${failed.length}장 생성 실패 (${usdLabel(spent)} 사용, 끝난 장면은 저장됨. 다시 시도하면 나머지만 만듭니다)\n${failed.join("\n")}`,
    );
  }
  return { created: todo.length, costUsd: spent };
}

/** 가장 최근 구성에서 이미지를 만들 때 쓴 프롬프트(장면 순서). 직접 올린 이미지는 프롬프트가 없어 빠진다. */
export function previousPrompts(assets: Pick<Asset, "sceneNo" | "meta">[]): string[] {
  const latest = Math.max(0, ...assets.map((asset) => Number(asset.meta.planVersion)).filter(Number.isFinite));
  const prompts = assets
    .filter((asset) => asset.meta.planVersion === latest && typeof asset.meta.prompt === "string")
    .sort((a, b) => (a.sceneNo ?? 0) - (b.sceneNo ?? 0))
    .map((asset) => String(asset.meta.prompt).replace(PROMPT_SUFFIX, "").trim());
  return [...new Set(prompts)];
}
