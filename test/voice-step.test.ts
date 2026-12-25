import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { speakableNarration } from "@/pipeline/steps/voice";
import { DEFAULT_VOICE_ID, findVoice, pickVoice, VOICES } from "@/pipeline/voices";
import { createMigratedSchema, testDatabaseUrl } from "./helpers/db";
import { validSubmission } from "./helpers/script";

describe("음성으로 읽을 글", () => {
  it("숫자 범위는 '에서' 로 읽게 바꾼다(물결표·하이픈·대시, 공백·전각 포함)", () => {
    expect(speakableNarration("피부는 28~30일, 노년은 45~50일 걸려요.")).toBe("피부는 28에서 30일, 노년은 45에서 50일 걸려요.");
    expect(speakableNarration("2 ~ 3주, 10～12시간, 1〜2번")).toBe("2에서 3주, 10에서 12시간, 1에서 2번");
    expect(speakableNarration("하루 3-5번, 10–12%, 0.5—1.5mg")).toBe("하루 3에서 5번, 10에서 12%, 0.5에서 1.5mg");
  });

  it("날짜처럼 이어진 숫자나 음수는 범위로 바꾸지 않는다", () => {
    expect(speakableNarration("2026-11-29 기준, 영하 -5도")).toBe("2026-11-29 기준, 영하 -5도");
  });

  it("서식으로 읽힐 수 있는 기호와 링크 문법은 빼고 글만 남긴다", () => {
    expect(speakableNarration("**중요**한 _성분_ `PDRN` #피부 [논문](https://x.y) | 끝~ <b>")).toBe(
      "중요한 성분 PDRN 피부 논문 끝 b",
    );
    expect(speakableNarration("정말 좋아요~ 오늘도~")).toBe("정말 좋아요 오늘도");
  });
});

describe("목소리와 음성 모델", () => {
  it("Google Chirp 3 HD 목소리 30개, 목록에 없는 목소리(예전 ElevenLabs 포함)는 기본으로", () => {
    expect(findVoice(DEFAULT_VOICE_ID)).toMatchObject({ provider: "google", id: "ko-KR-Chirp3-HD-Kore" });
    expect(VOICES.filter((voice) => voice.provider === "google")).toHaveLength(30);
    expect(new Set(VOICES.map((voice) => voice.id)).size).toBe(VOICES.length);
    expect(findVoice("없는-id")).toBeNull();
    expect(pickVoice("chirp3-hd", "5n5gqmaQi9Ewevrz7bOS").id).toBe(DEFAULT_VOICE_ID);
    expect(pickVoice("chirp3-hd", "5n5gqmaQi9Ewevrz7bOS", "ko-KR-Chirp3-HD-Charon").id).toBe("ko-KR-Chirp3-HD-Charon");
  });
});

describe("Google 음성 요청", () => {
  it("목소리 이름에서 언어 코드를 정하고 MP3 로 받는다. 키는 헤더로만 보낸다", async () => {
    const { createSynthesizer, speechBody } = await import("@/pipeline/providers/google-tts");
    expect(speechBody({ text: "안녕", voiceName: "ko-KR-Chirp3-HD-Kore" })).toEqual({
      input: { text: "안녕" },
      voice: { languageCode: "ko-KR", name: "ko-KR-Chirp3-HD-Kore" },
      audioConfig: { audioEncoding: "MP3" },
    });
    const requests: { url: string; init: RequestInit }[] = [];
    const ok = createSynthesizer("test-key", (async (url: string, init: RequestInit) => {
      requests.push({ url, init });
      return Response.json({ audioContent: Buffer.from([1, 2, 3]).toString("base64") });
    }) as unknown as typeof fetch);
    expect([...(await ok({ text: "안녕", voiceName: "ko-KR-Chirp3-HD-Kore" }))]).toEqual([1, 2, 3]);
    expect(requests[0].url).toBe("https://texttospeech.googleapis.com/v1/text:synthesize");
    expect(requests[0].url).not.toContain("test-key");
    expect((requests[0].init.headers as Record<string, string>)["x-goog-api-key"]).toBe("test-key");
  });

  it("오류는 Google 의 이유를 그대로 보여 주고, 너무 긴 글은 보내지 않는다", async () => {
    const { createSynthesizer } = await import("@/pipeline/providers/google-tts");
    let called = 0;
    const denied = createSynthesizer("k", (async () => {
      called++;
      return Response.json({ error: { status: "PERMISSION_DENIED", message: "API not enabled" } }, { status: 403 });
    }) as unknown as typeof fetch);
    await expect(denied({ text: "안녕", voiceName: "ko-KR-Chirp3-HD-Kore" })).rejects.toThrow(
      "Google 음성 생성 실패(403): PERMISSION_DENIED API not enabled",
    );
    await expect(denied({ text: "가".repeat(1700), voiceName: "ko-KR-Chirp3-HD-Kore" })).rejects.toThrow(
      "내레이션이 너무 깁니다",
    );
    expect(called).toBe(1);
  });
});

describe.skipIf(!testDatabaseUrl)("내레이션 생성 (실제 DB, 가짜 Google·Blob)", () => {
  let drop: () => Promise<void>;

  beforeAll(async () => {
    const schema = await createMigratedSchema("voice");
    drop = schema.drop;
    process.env.DATABASE_URL = schema.url;
    // 여기서는 기본 목소리를 본다. 채널 목소리는 autopilot.test.ts 에서 본다.
    const { query } = await import("@/lib/db");
    await query("update channels set voice_id = null");
  });

  afterAll(async () => {
    const { getPool } = await import("@/lib/db");
    await getPool().end();
    await drop();
  });

  async function approvedEpisode(topic: string) {
    const { query } = await import("@/lib/db");
    const { createEpisode, getEpisode } = await import("@/pipeline/episodes");
    const { saveScript } = await import("@/pipeline/scripts");
    const { toDraft } = await import("@/pipeline/script/schema");
    const episode = await createEpisode({ topic, outline: "" });
    await saveScript(episode.id, toDraft(validSubmission()), { source: "generated", warnings: [], model: null, usage: null });
    await query("update episodes set status = 'approved' where id = $1", [episode.id]);
    return (await getEpisode(episode.id))!;
  }

  it("설정의 목소리·음성 모델은 목록에 있는 값만 받는다", async () => {
    const { updateSettings } = await import("@/pipeline/settings");
    const base = { scriptModel: "", assistModel: "", videoModel: "", imageModel: "" };
    await expect(updateSettings({ ...base, voice: "가짜", voiceModel: "" })).rejects.toThrow("목록에 없는 목소리");
    await expect(updateSettings({ ...base, voice: "", voiceModel: "eleven_v3" })).rejects.toThrow("목록에 없는 음성 모델");
    expect(await updateSettings({ ...base, voice: "ko-KR-Chirp3-HD-Charon", voiceModel: "chirp3-hd" })).toMatchObject({
      voice: "ko-KR-Chirp3-HD-Charon",
      voiceModel: "chirp3-hd",
    });
    await updateSettings({ ...base, voice: "", voiceModel: "" });
  });

  it("예전에 ElevenLabs 를 골라 둔 쇼츠도 Chirp 기본 목소리로 만든다", async () => {
    const { query } = await import("@/lib/db");
    const { getEpisode } = await import("@/pipeline/episodes");
    const { runVoiceStep } = await import("@/pipeline/steps/voice");
    const episode = await approvedEpisode("예전 선택");
    await query("update episodes set voice_id = '5n5gqmaQi9Ewevrz7bOS', voice_model = 'eleven_v3' where id = $1", [episode.id]);
    const voices: string[] = [];
    const deps = {
      synthesize: async (request: { text: string; voiceName: string }) => {
        voices.push(request.voiceName);
        return Buffer.from([1]);
      },
      put: async (pathname: string) => ({ url: `https://blob.example/${pathname}` }),
    };
    await runVoiceStep((await getEpisode(episode.id))!, { deps });
    expect(voices).toEqual([DEFAULT_VOICE_ID]);
  });

  it("기본(Google Chirp 3 HD)으로 만들어 Blob 에 두고, 비용 없이 글자 수를 남긴다", async () => {
    const { runVoiceStep, googleCharsThisMonth } = await import("@/pipeline/steps/voice");
    const { listAssets } = await import("@/pipeline/assets");
    const episode = await approvedEpisode("구글");
    const before = await googleCharsThisMonth();
    const requests: { text: string; voiceName: string }[] = [];
    const uploads: string[] = [];
    const googleDeps = {
      synthesize: async (request: { text: string; voiceName: string }) => {
        requests.push(request);
        return Buffer.from([9, 9]);
      },
      put: async (pathname: string) => {
        uploads.push(pathname);
        return { url: `https://blob.example/${pathname}` };
      },
    };
    const result = await runVoiceStep(episode, { deps: googleDeps });
    expect(result.assetId).toBeGreaterThan(0);
    expect(requests).toHaveLength(1);
    expect(requests[0].voiceName).toBe(DEFAULT_VOICE_ID);
    expect(uploads).toEqual([`episodes/${episode.id}/narration-Kore.mp3`]);
    const [asset] = await listAssets(episode.id, "voice");
    expect(asset).toMatchObject({ model: "chirp3-hd", credits: 0, mmJobId: null });
    expect(asset.meta).toMatchObject({ provider: "google", voiceName: "Kore", chars: requests[0].text.length });
    expect(await googleCharsThisMonth()).toBe(before + requests[0].text.length);
  });

  it("이번 달 Google 무료 한도를 넘으면 시작하지 않는다", async () => {
    const { query } = await import("@/lib/db");
    const { runVoiceStep } = await import("@/pipeline/steps/voice");
    const episode = await approvedEpisode("구글 한도");
    await query(
      `insert into assets (episode_id, kind, model, credits, url, meta) values ($1, 'voice', 'chirp3-hd', 0, 'https://blob.example/x.mp3', $2)`,
      [episode.id, JSON.stringify({ provider: "google", chars: 999_990 })],
    );
    let called = false;
    const googleDeps = {
      synthesize: async () => {
        called = true;
        return Buffer.from([]);
      },
      put: async () => ({ url: "https://blob.example/y.mp3" }),
    };
    await expect(runVoiceStep(episode, { deps: googleDeps })).rejects.toThrow("Google 음성 무료 한도를 넘습니다");
    expect(called).toBe(false);
  });
});
