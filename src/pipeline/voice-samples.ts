import { query } from "@/lib/db";
import type { BlobPut } from "@/pipeline/providers/blob";
import type { Synthesize } from "@/pipeline/providers/google-tts";
import { googleCharsThisMonth } from "@/pipeline/steps/voice";
import { GOOGLE_FREE_CHARS, VOICES, type Voice } from "@/pipeline/voices";

// 목소리 미리 듣기: Google Chirp 3 HD 목소리마다 같은 한국어 문장을 읽은 샘플을 한 번 만들어 Blob 에 둔다.
// 설정 화면 버튼 → Actions(voice-samples). 문장이 바뀌었거나 없는 목소리만 만든다(30개 × 약 25자, 무료 한도 안).
// 영어가 섞인 문장이라 한국어와 영어 발음을 함께 들어 볼 수 있다.

export const SAMPLE_TEXT = "안녕하세요, 저는 chirp voice 입니다.";

export interface VoiceSample {
  voiceId: string;
  url: string;
  text: string;
  createdAt: Date;
}

export async function listVoiceSamples(): Promise<Map<string, VoiceSample>> {
  const rows = await query<VoiceSample>(
    `select voice_id as "voiceId", url, text, created_at as "createdAt" from voice_samples order by voice_id`,
  );
  return new Map(rows.map((row) => [row.voiceId, row]));
}

/** 샘플이 없거나 문장이 바뀐 Google 목소리. */
export function missingSamples(samples: Map<string, Pick<VoiceSample, "text">>): Voice[] {
  return VOICES.filter((voice) => voice.provider === "google" && samples.get(voice.id)?.text !== SAMPLE_TEXT);
}

export interface VoiceSampleDeps {
  synthesize: Synthesize;
  put: BlobPut;
}

export async function makeVoiceSamples(
  deps: VoiceSampleDeps,
  progress: (text: string) => Promise<void> = async () => {},
): Promise<{ made: number; chars: number }> {
  const todo = missingSamples(await listVoiceSamples());
  if (!todo.length) return { made: 0, chars: 0 };
  const need = todo.length * SAMPLE_TEXT.length;
  const used = await googleCharsThisMonth();
  if (used + need > GOOGLE_FREE_CHARS) {
    throw new Error(
      `이번 달 Google 음성 무료 한도를 넘습니다(사용 ${used.toLocaleString("ko-KR")}자 + ${need.toLocaleString("ko-KR")}자 > ${GOOGLE_FREE_CHARS.toLocaleString("ko-KR")}자).`,
    );
  }
  let made = 0;
  for (const voice of todo) {
    const audio = await deps.synthesize({ text: SAMPLE_TEXT, voiceName: voice.id });
    const { url } = await deps.put(`voices/samples/${voice.name}.mp3`, audio, "audio/mpeg");
    await query(
      `insert into voice_samples (voice_id, url, text, chars) values ($1, $2, $3, $4)
       on conflict (voice_id) do update set url = excluded.url, text = excluded.text, chars = excluded.chars, created_at = now()`,
      [voice.id, url, SAMPLE_TEXT, SAMPLE_TEXT.length],
    );
    made++;
    await progress(`${made}/${todo.length} ${voice.name}`);
  }
  return { made, chars: made * SAMPLE_TEXT.length };
}
