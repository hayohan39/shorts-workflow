import { query } from "@/lib/db";
import type { Episode } from "@/pipeline/episodes";
import { saveAsset } from "@/pipeline/assets";
import { createBlobPut, readBlobToken, type BlobPut } from "@/pipeline/providers/blob";
import { createSynthesizer, readGoogleTtsKey, type Synthesize } from "@/pipeline/providers/google-tts";
import { latestScript } from "@/pipeline/scripts";
import { getChannel } from "@/pipeline/channels";
import { getSettings } from "@/pipeline/settings";
import { recordUsage } from "@/pipeline/usage";
import { DEFAULT_VOICE_MODEL, GOOGLE_FREE_CHARS, isVoiceModel, pickVoice, type VoiceModel } from "@/pipeline/voices";

// 내레이션 생성(⑤-1). Google Chirp 3 HD(Cloud Text-to-Speech)로 음성 파일 하나를 만들어 Vercel Blob 에 두고
// assets(kind=voice)에 남긴다. 월 무료 글자 수 안에서만 만든다(넘을 것 같으면 시작하지 않음).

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
 * 음성으로 읽을 글로 바꾼다(자막은 대본 그대로). 2026-11-29 "28~30일, 노년은 45~50일" 이 두 물결표 사이 취소선이 되어
 * "2830일, 4550일" 로 읽힌 적이 있다(당시 편집 에이전트 경유). 음성 엔진이 기호를 엉뚱하게 읽지 않도록 일반적으로 바꾼다.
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

export async function runVoiceStep(
  episode: Episode,
  options: { progress?: (text: string) => Promise<void>; deps?: GoogleVoiceDeps } = {},
): Promise<{ assetId: number }> {
  const progress = options.progress ?? (async () => {});
  const script = await latestScript(episode.id);
  if (!script) throw new Error("대본이 없습니다. 대본을 먼저 만들고 승인하세요.");

  const [settings, channel] = await Promise.all([getSettings(), getChannel(episode.channel)]);
  const model: VoiceModel = [episode.voiceModel, settings.voiceModel].find(isVoiceModel) ?? DEFAULT_VOICE_MODEL;
  const voice = pickVoice(model, episode.voiceId, channel?.voiceId, settings.voice);
  const deps = options.deps ?? defaultGoogleVoiceDeps();

  const text = speakableNarration(script.narration);
  const used = await googleCharsThisMonth();
  if (used + text.length > GOOGLE_FREE_CHARS) {
    throw new Error(
      `이번 달 Google 음성 무료 한도를 넘습니다(사용 ${used.toLocaleString("ko-KR")}자 + ${text.length}자 > ${GOOGLE_FREE_CHARS.toLocaleString("ko-KR")}자). 다음 달에 하세요.`,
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
  // 월 무료 한도 안에서만 만들어 비용은 0. 글자 수를 남긴다.
  await recordUsage({
    kind: "narration",
    provider: "google_tts",
    model,
    episodeId: episode.id,
    channel: episode.channel,
    units: text.length,
    usd: 0,
  });
  await progress(
    `내레이션 저장 · Google 무료 한도 ${(used + text.length).toLocaleString("ko-KR")}/${GOOGLE_FREE_CHARS.toLocaleString("ko-KR")}자`,
  );
  return { assetId: asset.id };
}
