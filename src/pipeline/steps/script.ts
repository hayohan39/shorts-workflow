import Anthropic from "@anthropic-ai/sdk";
import { activeCharacter } from "@/pipeline/character";
import { listPicks, pickCountOk, pickRangeLabel } from "@/pipeline/clips/picks";
import { composeSettings, type Episode } from "@/pipeline/episodes";
import { readAnthropicKey } from "@/pipeline/providers/anthropic";
import { createSender, describeUsage, generateScript, ScriptGenerationError, type SendMessage } from "@/pipeline/script/generate";
import { DEFAULT_SCRIPT_MODEL } from "@/pipeline/script/model";
import { lengthRules } from "@/pipeline/script/schema";
import { latestScript, recentScripts, saveScript } from "@/pipeline/scripts";
import { getSettings } from "@/pipeline/settings";
import { getChannel } from "@/pipeline/channels";
import { currentPrompts, SCRIPT_COMMON_PROMPT_KEY, scriptPromptKey } from "@/pipeline/prompts";
import { exampleLines, promptExamples } from "@/pipeline/examples";
import { meterClaude } from "@/pipeline/usage";

/** 대본 생성 단계: 이전 버전의 반려 메모와 최근 편을 참고해 새 버전을 만든다. */
export async function runScriptStep(
  episode: Episode,
  options: { send?: SendMessage; progress?: (text: string) => Promise<void> } = {},
): Promise<void> {
  const progress = options.progress ?? (async () => {});
  const [previous, recent, settings, picks, channel, prompts, examples] = await Promise.all([
    latestScript(episode.id),
    recentScripts(episode),
    getSettings(),
    episode.route === "clips" ? listPicks(episode.id) : [],
    getChannel(episode.channel),
    currentPrompts([scriptPromptKey(episode.channel), SCRIPT_COMMON_PROMPT_KEY]),
    promptExamples(episode.channel, "script"),
  ]);
  if (episode.route === "clips" && !pickCountOk(episode, picks.length)) {
    throw new Error(`장면에 쓸 클립 ${pickRangeLabel(episode)}를 먼저 고르세요(지금 ${picks.length}개).`);
  }
  const sender = meterClaude(options.send ?? createSender(new Anthropic({ apiKey: readAnthropicKey() })), {
    kind: "script",
    episodeId: episode.id,
    channel: episode.channel,
  });
  const model = settings.scriptModel || DEFAULT_SCRIPT_MODEL;
  await progress(`자료 조사·대본 작성 중 (${model})`);
  const result = await generateScript(
    {
      topic: episode.topic,
      // 편집형은 고른 클립 수가 장면 수.
      rules: {
        ...lengthRules(episode.targetSeconds, {
          ...(episode.route === "clips" ? { scenes: picks.length } : {}),
          speed: composeSettings(episode, channel).narrationSpeed,
          range: channel?.lengthRange,
        }),
        imageOnly: episode.route === "ai",
      },
      outline: episode.outline,
      direction: episode.scriptDirection,
      reviewerNote: previous?.reviewerNote ?? null,
      previousNarration: previous?.reviewerNote ? previous.narration : null,
      recentEpisodes: recent.map((script) => ({
        title: script.title,
        hook: script.scenes[0]?.narration ?? "",
        sceneKinds: script.scenes.map((scene) => scene.kind).join("·"),
      })),
      clips: picks.map((clip) => ({ title: clip.title, keyword: clip.keyword, seconds: clip.durationSec, media: clip.media })),
      // 편집형은 장면을 AI 로 만들지 않아 캐릭터를 쓰지 않는다.
      character: episode.route === "clips" ? null : activeCharacter(channel?.character),
      examples: exampleLines(examples, "대본"),
    },
    {
      model,
      send: sender,
      onProgress: progress,
      channel: {
        guide: prompts.get(scriptPromptKey(episode.channel))?.body ?? "",
        commonGuide: prompts.get(SCRIPT_COMMON_PROMPT_KEY)?.body ?? "",
        descriptionFooter: channel?.descriptionFooter ?? "",
      },
    },
  ).catch((error: unknown) => {
    // 실패한 시도에도 비용이 들었으면 오류 메시지에 함께 남긴다(대시보드에 보임).
    if (error instanceof ScriptGenerationError && error.usage?.rounds) {
      error.message = `${error.message}\n(이번 시도: ${describeUsage(error.usage)})`;
    }
    throw error;
  });
  await progress(`대본 저장 중 · ${describeUsage(result.usage)}`);
  await saveScript(episode.id, result.draft, {
    source: "generated",
    warnings: result.warnings,
    model: result.model,
    usage: result.usage,
  });
}
