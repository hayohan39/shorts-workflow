import { query } from "@/lib/db";
import type { Episode } from "@/pipeline/episodes";
import { saveAsset } from "@/pipeline/assets";
import { monthlyCredits } from "@/pipeline/credits";
import { copyToBlob, createBlobPut, readBlobToken, type BlobPut } from "@/pipeline/providers/blob";
import { createSynthesizer, readGoogleTtsKey, type Synthesize } from "@/pipeline/providers/google-tts";
import {
  createManyMotionsClient,
  downloadHeaders,
  fetchManyMotionsAccount,
  numericFields,
  pickRemainingCredits,
  readManyMotionsKey,
  resolveManyMotionsUrl,
} from "@/pipeline/providers/manymotions";
import type { McpClient } from "@/pipeline/providers/mcp";
import { latestScript, type Script } from "@/pipeline/scripts";
import { getSettings } from "@/pipeline/settings";
import {
  DEFAULT_VOICE_MODEL,
  GOOGLE_FREE_CHARS,
  isVoiceModel,
  NARRATION_CREDITS,
  pickVoice,
  voiceProvider,
  type Voice,
  type VoiceModel,
} from "@/pipeline/voices";

// 내레이션 생성(⑤-1). 고른 음성 모델의 제공처로 음성 파일 하나를 만들어 Vercel Blob 에 두고 assets(kind=voice)에 남긴다.
//   - Google Chirp 3 HD(기본): Cloud Text-to-Speech 를 직접 부른다. 월 무료 글자 수 안에서만 만든다(넘을 것 같으면 시작하지 않음).
//   - ElevenLabs: ManyMotions 영상 편집 에이전트에게 음성 하나만 만들게 한다. 지시 1회에 5크레딧 + 음성 75크레딧
//     (2026-10-14 실측 합계 80). 확인 질문으로 끝나면 한 번만 더 지시한다.

const MAX_TURNS = 2;

export interface VoiceStepDeps {
  editor: Pick<McpClient, "callTool">;
  /** 지금 남은 ManyMotions 크레딧(실제 차감액 계산용). 모르면 null. */
  readBalance: () => Promise<number | null>;
  put: BlobPut;
  fetchImpl?: typeof fetch;
  /** 결과 파일을 받을 때 붙일 인증 헤더(ManyMotions 주소일 때만 붙는다). */
  headersFor?: (url: string) => Record<string, string> | undefined;
}

export function defaultVoiceDeps(): VoiceStepDeps {
  const key = readManyMotionsKey();
  return {
    editor: createManyMotionsClient(key),
    readBalance: async () => {
      try {
        return pickRemainingCredits(numericFields(await fetchManyMotionsAccount(key)))?.credits ?? null;
      } catch {
        return null;
      }
    },
    put: createBlobPut(readBlobToken()),
    headersFor: (url) => downloadHeaders(url, key),
  };
}

export interface GoogleVoiceDeps {
  synthesize: Synthesize;
  put: BlobPut;
}

export function defaultGoogleVoiceDeps(): GoogleVoiceDeps {
  return { synthesize: createSynthesizer(readGoogleTtsKey()), put: createBlobPut(readBlobToken()) };
}

/** 이번 달(UTC) Google 로 만든 글자 수(내레이션 + 목소리 샘플). 무료 한도를 넘지 않게 시작 전에 센다. */
export async function googleCharsThisMonth(): Promise<number> {
  const [row] = await query<{ chars: string }>(
    `with month as (select date_trunc('month', now() at time zone 'utc') at time zone 'utc' as since)
     select (select coalesce(sum((meta->>'chars')::int), 0) from assets, month
              where kind = 'voice' and meta->>'provider' = 'google' and created_at >= month.since)
          + (select coalesce(sum(chars), 0) from voice_samples, month where created_at >= month.since) as chars`,
  );
  return Number(row?.chars ?? 0);
}

/**
 * 음성으로 읽을 글로 바꾼다(자막은 대본 그대로). 내레이션은 편집 에이전트(LLM)를 거쳐 음성이 되는데, 에이전트가 글을
 * 마크다운으로 읽어 기호가 서식으로 사라질 수 있다. 2026-11-29 "28~30일, 노년은 45~50일" 이 두 물결표 사이 취소선이 되어
 * "2830일, 4550일" 로 읽혔다. 같은 종류의 문제를 막도록 일반적으로 바꾼다.
 *   - 숫자 범위: "28~30", "3-5", "10–12" → "28에서 30"(소리 내어 읽는 말). 날짜처럼 이어진 "2026-11-29" 는 그대로.
 *   - 링크 [글](주소) → 글
 *   - 서식으로 읽힐 수 있는 기호(* _ ` # ~ | < > [ ])는 뺀다. 소리로는 읽지 않는 기호다.
 */
export function speakableNarration(text: string): string {
  return text
    .replace(/(\d)\s*[~～〜]\s*(?=\d)/g, "$1에서 ")
    .replace(/(?<![\d.\-–—])(\d+(?:\.\d+)?)\s*[-–—]\s*(\d+(?:\.\d+)?)(?![\d.\-–—])/g, "$1에서 $2")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`#~～〜|<>[\]]/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

export function narrationInstruction(voice: Voice, model: VoiceModel, text: string): string {
  return [
    `ElevenLabs ${model} 모델, voice_id ${voice.id} (${voice.name}) 목소리로 아래 한국어 내레이션 전체를 음성 파일 하나로 생성해 voice 트랙에 넣어 주세요.`,
    "문장을 바꾸거나 줄이지 말고 그대로 읽어 주세요. 영상·이미지·음악·효과음은 만들지 마세요. 확인 질문 없이 바로 진행하세요.",
    "내레이션은 마크다운이 아닌 평문입니다. 기호를 서식으로 해석하지 말고, 숫자와 단위를 빠짐없이 읽어 주세요.",
    "",
    "내레이션:",
    `"""${speakableNarration(text)}"""`,
  ].join("\n");
}

interface EditorReply {
  assistant_text?: string;
  assets_created?: { id?: string; kind?: string; url?: string }[];
}

export interface ReadReply {
  /** 에이전트의 답 글(확인 질문 등). */
  text: string;
  audio: { id: string | null; url: string } | null;
  /** 실패했을 때 화면에 남길 한 줄 요약. 문서와 다른 모양이어도 원문을 버리지 않는다. */
  summary: string;
}

const clip = (text: string, max = 300) => (text.length > max ? `${text.slice(0, max)}…` : text);

/**
 * 편집 에이전트의 답을 읽는다. 문서의 모양({ assistant_text, assets_created })이 아니면(평문 오류, 다른 필드)
 * 그 원문을 summary 에 남겨, 음성을 못 받았을 때 진짜 이유가 화면에 보이게 한다.
 */
export function readEditorReply(raw: unknown): ReadReply {
  if (raw === null || raw === undefined || raw === "") return { text: "", audio: null, summary: "(빈 답)" };
  if (typeof raw === "string") return { text: raw, audio: null, summary: `평문 답: ${clip(raw)}` };
  if (typeof raw !== "object" || Array.isArray(raw))
    return { text: "", audio: null, summary: `예상과 다른 답: ${clip(JSON.stringify(raw))}` };
  const reply = raw as EditorReply;
  const text = typeof reply.assistant_text === "string" ? reply.assistant_text : "";
  const assets = Array.isArray(reply.assets_created) ? reply.assets_created : [];
  const asset = assets.find((a) => (a.kind === "audio" || a.kind === "voice") && a.url);
  const audio = asset?.url ? { id: asset.id ?? null, url: asset.url } : null;
  if (!text) return { text, audio, summary: `예상과 다른 답: ${clip(JSON.stringify(raw))}` };
  const kinds = assets.map((a) => a.kind ?? "?");
  return { text, audio, summary: clip(text) + (kinds.length ? ` (생성물: ${kinds.join(", ")})` : "") };
}

export async function runVoiceStep(
  episode: Episode,
  options: {
    progress?: (text: string) => Promise<void>;
    deps?: VoiceStepDeps;
    googleDeps?: GoogleVoiceDeps;
  } = {},
): Promise<{ assetId: number; credits: number }> {
  const progress = options.progress ?? (async () => {});
  const script = await latestScript(episode.id);
  if (!script) throw new Error("대본이 없습니다. 대본을 먼저 만들고 승인하세요.");

  const settings = await getSettings();
  const model: VoiceModel = [episode.voiceModel, settings.voiceModel].find(isVoiceModel) ?? DEFAULT_VOICE_MODEL;
  const voice = pickVoice(model, episode.voiceId, settings.voice);
  if (voiceProvider(model) === "google") {
    return runGoogleVoice(episode, script, voice, model, progress, options.googleDeps ?? defaultGoogleVoiceDeps());
  }

  const credits = await monthlyCredits();
  if (credits.used + NARRATION_CREDITS > credits.limit) {
    throw new Error(
      `이번 달 크레딧 한도를 넘습니다(사용 ${credits.used.toLocaleString("ko-KR")} + 예상 ${NARRATION_CREDITS} > 한도 ${credits.limit.toLocaleString("ko-KR")}). 설정에서 한도를 올리거나 다음 달에 하세요.`,
    );
  }

  const deps = options.deps ?? defaultVoiceDeps();
  const before = await deps.readBalance();
  await progress(`${voice.name} 목소리로 내레이션 만드는 중`);
  const project = (await deps.editor.callTool("video_editor_create_project", {
    name: `episode-${episode.id}-narration`,
    aspect_ratio: "9:16",
  })) as { project_id?: string };
  if (!project.project_id) throw new Error("ManyMotions 편집 프로젝트를 만들지 못했습니다.");

  let instruction = narrationInstruction(voice, model, script.narration);
  let audio: { id: string | null; url: string } | null = null;
  let lastText = "";
  const summaries: string[] = [];
  for (let turn = 0; turn < MAX_TURNS && !audio; turn++) {
    const raw = await deps.editor.callTool("video_editor_instruct", {
      project_id: project.project_id,
      instruction,
    });
    const reply = readEditorReply(raw);
    lastText = reply.text;
    audio = reply.audio;
    summaries.push(reply.summary);
    // 원문은 Actions 로그에도 남긴다(비밀값 없음: 에이전트 답·생성물 주소뿐).
    if (!audio) console.log(`편집 에이전트 답 ${turn + 1}:`, clip(typeof raw === "string" ? raw : JSON.stringify(raw), 2000));
    instruction = "네, 확인 없이 바로 진행하세요. 위 내레이션 음성 하나만 만들고 다른 것은 만들지 마세요.";
  }
  if (!audio) {
    const answers = summaries.length > 1 ? summaries.map((summary, i) => `${i + 1}) ${summary}`).join(" / ") : summaries[0];
    throw new Error(`내레이션 음성을 받지 못했습니다. 에이전트 답: ${answers}`);
  }

  await progress("음성 파일 저장 중");
  const sourceUrl = resolveManyMotionsUrl(audio.url);
  const stored = await copyToBlob(sourceUrl, `episodes/${episode.id}/narration-${voice.id}.mp3`, {
    put: deps.put,
    fetchImpl: deps.fetchImpl,
    headers: deps.headersFor?.(sourceUrl),
  });

  // 실제 차감액은 잔액 차이로 잰다. 잔액을 못 읽으면 실측 평균으로 적고 추정이라고 남긴다.
  const after = await deps.readBalance();
  const measured = before !== null && after !== null && before >= after ? before - after : null;
  const used = measured ?? NARRATION_CREDITS;
  const asset = await saveAsset({
    episodeId: episode.id,
    kind: "voice",
    model,
    mmJobId: audio.id,
    credits: used,
    url: stored.url,
    meta: {
      provider: "elevenlabs",
      voiceId: voice.id,
      voiceName: voice.name,
      voiceModel: model,
      text: script.narration,
      scriptVersion: script.version,
      projectId: project.project_id,
      sourceUrl,
      creditsEstimated: measured === null,
      agentText: lastText.slice(0, 500),
    },
  });
  await progress(`내레이션 저장 · ${used}크레딧`);
  return { assetId: asset.id, credits: used };
}

async function runGoogleVoice(
  episode: Episode,
  script: Script,
  voice: Voice,
  model: VoiceModel,
  progress: (text: string) => Promise<void>,
  deps: GoogleVoiceDeps,
): Promise<{ assetId: number; credits: number }> {
  const text = speakableNarration(script.narration);
  const used = await googleCharsThisMonth();
  if (used + text.length > GOOGLE_FREE_CHARS) {
    throw new Error(
      `이번 달 Google 음성 무료 한도를 넘습니다(사용 ${used.toLocaleString("ko-KR")}자 + ${text.length}자 > ${GOOGLE_FREE_CHARS.toLocaleString("ko-KR")}자). 다음 달에 하거나 다른 음성 모델을 고르세요.`,
    );
  }
  await progress(`${voice.name} 목소리로 내레이션 만드는 중 (Google Chirp 3 HD)`);
  const audio = await deps.synthesize({ text, voiceName: voice.id });
  await progress("음성 파일 저장 중");
  const stored = await deps.put(`episodes/${episode.id}/narration-${voice.name}.mp3`, audio, "audio/mpeg");
  const asset = await saveAsset({
    episodeId: episode.id,
    kind: "voice",
    model,
    mmJobId: null,
    credits: 0,
    url: stored.url,
    meta: {
      provider: "google",
      voiceId: voice.id,
      voiceName: voice.name,
      voiceModel: model,
      text: script.narration,
      chars: text.length,
      scriptVersion: script.version,
    },
  });
  await progress(
    `내레이션 저장 · Google 무료 한도 ${(used + text.length).toLocaleString("ko-KR")}/${GOOGLE_FREE_CHARS.toLocaleString("ko-KR")}자`,
  );
  return { assetId: asset.id, credits: 0 };
}
