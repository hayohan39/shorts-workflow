import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { missingSamples, SAMPLE_TEXT } from "@/pipeline/voice-samples";
import { VOICES } from "@/pipeline/voices";
import { createMigratedSchema, testDatabaseUrl } from "./helpers/db";

const GOOGLE = VOICES.filter((voice) => voice.provider === "google");

describe("목소리 샘플 대상", () => {
  it("Google 목소리 중 샘플이 없거나 문장이 바뀐 것만", () => {
    expect(missingSamples(new Map())).toHaveLength(30);
    const samples = new Map(GOOGLE.map((voice) => [voice.id, { text: SAMPLE_TEXT }]));
    expect(missingSamples(samples)).toEqual([]);
    samples.set(GOOGLE[3].id, { text: "예전 문장" });
    expect(missingSamples(samples).map((voice) => voice.id)).toEqual([GOOGLE[3].id]);
  });
});

describe.skipIf(!testDatabaseUrl)("목소리 샘플 만들기 (실제 DB, 가짜 Google·Blob)", () => {
  let drop: () => Promise<void>;

  beforeAll(async () => {
    const schema = await createMigratedSchema("voicesamples");
    drop = schema.drop;
    process.env.DATABASE_URL = schema.url;
  });

  afterAll(async () => {
    const { getPool } = await import("@/lib/db");
    await getPool().end();
    await drop();
  });

  function fakeDeps() {
    const voices: string[] = [];
    return {
      voices,
      deps: {
        synthesize: async (request: { text: string; voiceName: string }) => {
          voices.push(request.voiceName);
          return Buffer.from([1]);
        },
        put: async (pathname: string) => ({ url: `https://blob.example/${pathname}` }),
      },
    };
  }

  it("없는 목소리만 만들고, 글자 수는 무료 한도 계산에 들어간다", async () => {
    const { makeVoiceSamples, listVoiceSamples } = await import("@/pipeline/voice-samples");
    const { googleCharsThisMonth } = await import("@/pipeline/steps/voice");
    const first = fakeDeps();
    expect(await makeVoiceSamples(first.deps)).toEqual({ made: 30, chars: 30 * SAMPLE_TEXT.length });
    expect(first.voices).toEqual(GOOGLE.map((voice) => voice.id));
    const samples = await listVoiceSamples();
    expect(samples.get("ko-KR-Chirp3-HD-Kore")).toMatchObject({
      url: "https://blob.example/voices/samples/Kore.mp3",
      text: SAMPLE_TEXT,
    });
    expect(await googleCharsThisMonth()).toBe(30 * SAMPLE_TEXT.length);

    const again = fakeDeps();
    expect(await makeVoiceSamples(again.deps)).toEqual({ made: 0, chars: 0 });
    expect(again.voices).toEqual([]);
  });

  it("무료 한도를 넘을 것 같으면 만들지 않는다", async () => {
    const { query } = await import("@/lib/db");
    const { makeVoiceSamples } = await import("@/pipeline/voice-samples");
    await query("delete from voice_samples where voice_id = $1", ["ko-KR-Chirp3-HD-Kore"]);
    await query("insert into voice_samples (voice_id, url, text, chars) values ('x', 'https://blob.example/x.mp3', 'x', 999990)");
    const { deps, voices } = fakeDeps();
    await expect(makeVoiceSamples(deps)).rejects.toThrow("무료 한도를 넘습니다");
    expect(voices).toEqual([]);
  });
});
