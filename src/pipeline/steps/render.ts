import type { Episode } from "@/pipeline/episodes";
import { activeCharacter, characterPrompt } from "@/pipeline/character";
import { getChannel } from "@/pipeline/channels";
import { listAssets, saveAsset, type Asset } from "@/pipeline/assets";
import { createBlobPut, readBlobToken, type BlobPut } from "@/pipeline/providers/blob";
import { probeMedia } from "@/pipeline/compose/ffmpeg";
import { planTimeline } from "@/pipeline/compose/timeline";
import {
  GEMINI_IMAGE_MODEL,
  GEMINI_IMAGE_USD,
  GEMINI_REFERENCE_MAX,
  GEMINI_VIDEO_MODEL,
  GEMINI_VIDEO_SECONDS,
  GEMINI_VIDEO_USD_PER_SECOND,
  generateGeminiImage,
  generateGeminiVideo,
  geminiVideoUsd,
  isGeminiModel,
  readGeminiKey,
} from "@/pipeline/providers/gemini";
import { CHARS_PER_SECOND, countChars, type Scene } from "@/pipeline/script/schema";
import { latestScript } from "@/pipeline/scripts";
import { getSettings, type Settings } from "@/pipeline/settings";
import { recordUsage } from "@/pipeline/usage";

// 장면 생성(⑤-2): 대본의 장면마다 영상·이미지를 Google Gemini 로 만들어 Vercel Blob 에 저장한다(2026-12-11~, ManyMotions 제거).
//   영상: Gemini Omni 1.2 Flash(720p) · 이미지: Nano Banana 2(2K, 캐릭터 참고 이미지 최대 3장)
//   영상 길이는 그 장면 내레이션이 읽히는 길이에 맞춘다(videoSceneSeconds). 5초로 만들어 늘려 재생하면 화면이
//   끊겨 보여서다(2026-12-12). 합성의 느리게 재생은 작은 차이를 메우는 안전장치로만 남는다.
// 장면들을 한꺼번에 요청하고 각각 끝나기를 기다린다. 일부가 실패해도 끝난 장면은 저장하고,
// 다시 시도하면 같은 대본 버전에서 아직 없는 장면만 만든다(비용을 두 번 쓰지 않게).

/** 길이를 모를 때 영상 장면 길이(초). */
const VIDEO_SCENE_SECONDS = 5;

const clampVideoSeconds = (seconds: number) =>
  Math.min(GEMINI_VIDEO_SECONDS.max, Math.max(GEMINI_VIDEO_SECONDS.min, Math.ceil(seconds)));

/**
 * 장면마다 만들 영상 길이(초): 합성과 같은 방식(planTimeline, 내레이션 길이를 장면 글자 수 비율로 나눔)으로 그 장면이
 * 화면에 보일 길이를 올림하고 Gemini 범위(3~15초)로 맞춘다. 내레이션이 아직 없으면 글자 수로 읽는 시간을 어림한다.
 */
export function videoSceneSeconds(
  scenes: Pick<Scene, "no" | "kind" | "narration">[],
  narrationSeconds: number | null,
): Map<number, number> {
  const total = narrationSeconds ?? scenes.reduce((sum, scene) => sum + countChars(scene.narration), 0) / CHARS_PER_SECOND;
  return new Map(planTimeline(scenes, Math.max(total, 1)).scenes.map((scene) => [scene.no, clampVideoSeconds(scene.duration)]));
}

/** 장면을 만들 모델. 설정에 Gemini 모델이 있으면 그것, 없으면(예전 ManyMotions 값 포함) 기본 Gemini 모델. */
export interface SceneModels {
  video: string;
  image: string;
}

export function sceneModels(settings: Pick<Settings, "videoModel" | "imageModel">): SceneModels {
  return {
    video: isGeminiModel(settings.videoModel) ? settings.videoModel! : GEMINI_VIDEO_MODEL,
    image: isGeminiModel(settings.imageModel) ? settings.imageModel! : GEMINI_IMAGE_MODEL,
  };
}

export async function currentModels(): Promise<SceneModels> {
  return sceneModels(await getSettings());
}

/** 장면 하나의 예상 비용(USD). 영상은 길이(초)에 비례한다. 실제 청구는 AI Studio 결제 화면. */
export function sceneUsd(kind: Scene["kind"], seconds = VIDEO_SCENE_SECONDS): number {
  return kind === "image" ? GEMINI_IMAGE_USD : geminiVideoUsd(seconds);
}

/** 남은 장면들의 예상 비용. 영상은 그 장면 내레이션 글자 수로 어림한 길이로. */
export function estimateScenesUsd(scenes: Pick<Scene, "kind" | "narration">[]): number {
  return scenes.reduce(
    (sum, scene) => sum + sceneUsd(scene.kind, clampVideoSeconds(countChars(scene.narration) / CHARS_PER_SECOND)),
    0,
  );
}

/** "초당 약 $0.07" (영상 장면 다시 만들기 안내) */
export const VIDEO_USD_PER_SECOND_LABEL = `초당 약 $${GEMINI_VIDEO_USD_PER_SECOND.toFixed(2)}`;

/** "약 $0.45" */
export function usdLabel(usd: number): string {
  return `약 $${usd.toFixed(2)}`;
}

export interface RenderStepDeps {
  put: BlobPut;
  fetchImpl?: typeof fetch;
  /** 없으면 GEMINI_API_KEY 를 읽는다. */
  geminiKey?: string;
  geminiPoll?: { intervalMs: number; timeoutMs: number; sleep?: (ms: number) => Promise<void> };
  /** 내레이션 파일 길이(초). 없으면 ffprobe 로 주소를 바로 읽는다. 못 읽으면 null(글자 수로 어림). */
  narrationSeconds?: (url: string) => Promise<number | null>;
}

export function defaultRenderDeps(): RenderStepDeps {
  return { put: createBlobPut(readBlobToken()) };
}

/**
 * 장면 하나를 Gemini 로 만들어 Blob 에 둔다(장면 생성과 하박 이미지가 같이 쓴다).
 * 영상은 장면 길이(params.duration)만큼, 이미지는 캐릭터 참고 이미지(image_urls)를 내려받아 같이 보낸다.
 */
export async function generateToBlob(
  deps: RenderStepDeps,
  input: { kind: Scene["kind"]; modelId: string; params: Record<string, unknown>; pathname: string },
): Promise<{ url: string; costUsd: number; units: number }> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const key = deps.geminiKey ?? readGeminiKey();
  const prompt = String(input.params.prompt ?? "");
  const aspectRatio = String(input.params.aspect_ratio ?? "9:16");
  if (input.kind === "video") {
    const seconds = Number(input.params.duration) || VIDEO_SCENE_SECONDS;
    const video = await generateGeminiVideo(
      { modelId: input.modelId, prompt, seconds, aspectRatio },
      { key, fetchImpl, poll: deps.geminiPoll },
    );
    const { url } = await deps.put(input.pathname, video.bytes, video.mimeType);
    const usd = geminiVideoUsd(seconds);
    return { url, costUsd: usd, units: Math.round(usd / GEMINI_VIDEO_USD_PER_SECOND) };
  }
  const urls = Array.isArray(input.params.image_urls) ? (input.params.image_urls as string[]) : [];
  const references = await Promise.all(
    urls.slice(0, GEMINI_REFERENCE_MAX).map(async (url) => {
      const response = await fetchImpl(url);
      if (!response.ok) throw new Error(`캐릭터 참고 이미지를 내려받지 못했습니다(HTTP ${response.status}).`);
      return { data: Buffer.from(await response.arrayBuffer()), mimeType: response.headers.get("content-type") ?? "image/png" };
    }),
  );
  const image = await generateGeminiImage({ modelId: input.modelId, prompt, references, aspectRatio }, { key, fetchImpl });
  const { url } = await deps.put(input.pathname, image.bytes, image.mimeType);
  return { url, costUsd: GEMINI_IMAGE_USD, units: 1 };
}

/** 이 대본 버전으로 이미 만든 장면(장면 번호 → 생성물). "다시 만들기"로 물린 생성물(meta.retired)은 빼서 다시 만들게 한다. */
export function scenesDone(assets: Asset[], scriptVersion: number): Map<number, Asset> {
  const done = new Map<number, Asset>();
  for (const asset of assets) {
    if ((asset.kind !== "video" && asset.kind !== "image") || asset.sceneNo === null) continue;
    if (asset.meta.scriptVersion !== scriptVersion || asset.meta.retired === true || done.has(asset.sceneNo)) continue;
    done.set(asset.sceneNo, asset);
  }
  return done;
}

/** 장면 하나 다시 만들기에서 적은 새 프롬프트(장면 번호 → 가장 최근 것). scene-redo.ts 참고. */
export function redoPrompts(assets: Asset[], scriptVersion: number): Map<number, string> {
  const prompts = new Map<number, string>();
  for (const asset of assets) {
    if (asset.sceneNo === null || asset.meta.scriptVersion !== scriptVersion || prompts.has(asset.sceneNo)) continue;
    if (asset.meta.retired === true && typeof asset.meta.redoPrompt === "string")
      prompts.set(asset.sceneNo, asset.meta.redoPrompt);
  }
  return prompts;
}

/** 빠진 장면이 있는가(다시 만들기로 물린 장면 포함). 영상 검토 중 장면 생성을 허용할지 정할 때 쓴다. */
export async function hasMissingScenes(episodeId: number): Promise<boolean> {
  const script = await latestScript(episodeId);
  if (!script) return false;
  const done = scenesDone(await listAssets(episodeId), script.version);
  return script.scenes.some((scene) => !done.has(scene.no));
}

export async function runRenderStep(
  episode: Episode,
  options: { progress?: (text: string) => Promise<void>; deps?: RenderStepDeps } = {},
): Promise<{ created: number; costUsd: number }> {
  const progress = options.progress ?? (async () => {});
  const script = await latestScript(episode.id);
  if (!script) throw new Error("대본이 없습니다. 대본을 먼저 만들고 승인하세요.");

  const assets = await listAssets(episode.id);
  const done = scenesDone(assets, script.version);
  const prompts = redoPrompts(assets, script.version);
  const todo = script.scenes.filter((scene) => !done.has(scene.no));
  if (!todo.length) {
    await progress("모든 장면이 이미 있습니다");
    return { created: 0, costUsd: 0 };
  }

  const models = await currentModels();
  // 채널 대표 캐릭터: 켜져 있고 참고 이미지가 있으면, 대본에서 캐릭터 장면으로 표시한 이미지 장면에 참고 이미지를 같이 보낸다.
  const character = characterRefs(activeCharacter((await getChannel(episode.channel))?.character));

  const deps = options.deps ?? defaultRenderDeps();
  // 영상 길이: 내레이션이 있으면 실제 길이로, 없으면 글자 수로 어림해 장면마다 정한다.
  const voice = assets.find((asset) => asset.kind === "voice" && asset.url);
  const spoken = voice ? await (deps.narrationSeconds ?? readNarrationSeconds)(voice.url!) : null;
  const videoSeconds = videoSceneSeconds(script.scenes, spoken);
  const total = script.scenes.length;
  let finished = done.size;
  let spent = 0;
  await progress(`장면 ${todo.map((scene) => scene.no).join("·")}번 생성 요청 중`);

  const renderScene = async (planned: Scene) => {
    // 다시 만들기로 적은 프롬프트가 있으면 그걸로.
    const redo = prompts.get(planned.no);
    const scene = redo ? { ...planned, prompt: redo } : planned;
    const withRef = scene.kind === "image" && scene.character === true && character !== null;
    const modelId = scene.kind === "video" ? models.video : models.image;
    const params =
      scene.kind === "video"
        ? { prompt: scene.prompt, duration: videoSeconds.get(scene.no) ?? VIDEO_SCENE_SECONDS, aspect_ratio: "9:16" }
        : withRef
          ? { prompt: characterPrompt(scene.prompt, character), aspect_ratio: "9:16", image_urls: character.imageUrls }
          : { prompt: scene.prompt, aspect_ratio: "9:16" };
    const made = await generateToBlob(deps, {
      kind: scene.kind,
      modelId,
      params,
      pathname: `episodes/${episode.id}/scene-${scene.no}.${scene.kind === "video" ? "mp4" : "jpg"}`,
    });
    await saveAsset({
      episodeId: episode.id,
      kind: scene.kind,
      sceneNo: scene.no,
      model: modelId,
      credits: 0,
      url: made.url,
      meta: {
        scriptVersion: script.version,
        prompt: scene.prompt,
        costUsd: made.costUsd,
        ...(withRef ? { character: true } : {}),
        ...(redo ? { redo: true } : {}),
      },
    });
    await recordUsage({
      kind: scene.kind === "video" ? "scene_video" : "scene_image",
      provider: "gemini",
      model: modelId,
      episodeId: episode.id,
      channel: episode.channel,
      units: made.units,
      usd: made.costUsd,
    });
    finished++;
    spent += made.costUsd;
    await progress(`장면 ${finished}/${total} 완료 · ${usdLabel(spent)}`);
  };

  const results = await Promise.allSettled(todo.map(renderScene));
  const failed = results.flatMap((result, index) =>
    result.status === "rejected"
      ? [`${todo[index].no}번: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`]
      : [],
  );
  if (failed.length) {
    throw new Error(
      `장면 ${failed.length}개 생성 실패 (${usdLabel(spent)} 사용, 끝난 장면은 저장됨. 다시 시도하면 나머지만 만듭니다)\n${failed.join("\n")}`,
    );
  }
  return { created: todo.length, costUsd: spent };
}

/** 캐릭터 참고 이미지: Gemini 이미지 모델이 한 번에 받는 만큼(최대 GEMINI_REFERENCE_MAX 장). 캐릭터가 없으면 null(기존대로). */
export function characterRefs<T extends { imageUrls: string[] }>(character: T | null): T | null {
  return character ? { ...character, imageUrls: character.imageUrls.slice(0, GEMINI_REFERENCE_MAX) } : null;
}

async function readNarrationSeconds(url: string): Promise<number | null> {
  try {
    const { duration } = await probeMedia(url);
    return duration > 0 ? duration : null;
  } catch (error) {
    console.warn(`내레이션 길이를 읽지 못해 글자 수로 어림합니다: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}
