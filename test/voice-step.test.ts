import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { narrationInstruction, readEditorReply, speakableNarration, type VoiceStepDeps } from "@/pipeline/steps/voice";
import { DEFAULT_VOICE_ID, findVoice, pickVoice, VOICES } from "@/pipeline/voices";
import { createMigratedSchema, testDatabaseUrl } from "./helpers/db";
import { validSubmission } from "./helpers/script";

const ELEVEN = VOICES.filter((voice) => voice.provider === "elevenlabs");

describe("내레이션 지시문", () => {
  it("목소리 ID·모델·대본 전체를 넣고, 다른 생성은 막는다", () => {
    const text = narrationInstruction(ELEVEN[0], "eleven_v3", "첫 문장. 둘째 문장.");
    expect(text).toContain(`voice_id ${ELEVEN[0].id}`);
    expect(text).toContain("eleven_v3");
    expect(text).toContain('"""첫 문장. 둘째 문장."""');
    expect(text).toContain("영상·이미지·음악·효과음은 만들지 마세요");
    expect(findVoice("없는-id")).toBeNull();
  });
});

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

  it("지시문에는 바꾼 글과 '평문으로 읽으라' 는 말이 들어간다", () => {
    const instruction = narrationInstruction(ELEVEN[0], "eleven_v3", "28~30일");
    expect(instruction).toContain('"""28에서 30일"""');
    expect(instruction).toContain("마크다운이 아닌 평문");
  });
});

describe("편집 에이전트 답 읽기", () => {
  it("문서 모양이면 답 글과 음성을, 다른 모양이면 원문을 요약에 남긴다(진짜 실패 이유가 보이게)", () => {
    const audio = { id: "va_1", kind: "audio", url: "https://x/o.mp3" };
    expect(readEditorReply({ assistant_text: "만들었어요", assets_created: [audio] })).toEqual({
      text: "만들었어요",
      audio: { id: "va_1", url: "https://x/o.mp3" },
      summary: "만들었어요 (생성물: audio)",
    });
    expect(
      readEditorReply({ assistant_text: "이미지를 만들었어요", assets_created: [{ kind: "image", url: "https://x/i.png" }] }),
    ).toMatchObject({
      audio: null,
      summary: "이미지를 만들었어요 (생성물: image)",
    });
    // 평문 오류(JSON 이 아닌 답)는 그대로 보인다.
    expect(readEditorReply("Missing scope: video-editor:write")).toEqual({
      text: "Missing scope: video-editor:write",
      audio: null,
      summary: "평문 답: Missing scope: video-editor:write",
    });
    // 답 글 필드가 없는 다른 모양
    expect(readEditorReply({ result: { message: "queued" } }).summary).toBe('예상과 다른 답: {"result":{"message":"queued"}}');
    expect(readEditorReply(undefined).summary).toBe("(빈 답)");
    expect(readEditorReply("").summary).toBe("(빈 답)");
    expect(readEditorReply("가".repeat(400)).summary).toHaveLength("평문 답: ".length + 301);
  });
});

describe("목소리와 음성 모델", () => {
  it("기본은 Google Chirp 3 HD 이고, 모델의 제공처에 맞는 목소리만 고른다", () => {
    expect(findVoice(DEFAULT_VOICE_ID)).toMatchObject({ provider: "google", id: "ko-KR-Chirp3-HD-Kore" });
    expect(VOICES.filter((voice) => voice.provider === "google")).toHaveLength(30);
    expect(new Set(VOICES.map((voice) => voice.id)).size).toBe(VOICES.length);
    // ElevenLabs 목소리를 골라 둔 쇼츠라도 Google 모델이면 Google 기본 목소리로
    expect(pickVoice("chirp3-hd", ELEVEN[2].id).id).toBe(DEFAULT_VOICE_ID);
    expect(pickVoice("chirp3-hd", ELEVEN[2].id, "ko-KR-Chirp3-HD-Charon").id).toBe("ko-KR-Chirp3-HD-Charon");
    expect(pickVoice("eleven_v3", DEFAULT_VOICE_ID).id).toBe(ELEVEN[0].id);
    expect(pickVoice("eleven_v3", null, ELEVEN[3].id).id).toBe(ELEVEN[3].id);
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

describe.skipIf(!testDatabaseUrl)("내레이션 생성 (실제 DB, 가짜 ManyMotions·Google·Blob)", () => {
  let drop: () => Promise<void>;

  beforeAll(async () => {
    const schema = await createMigratedSchema("voice");
    drop = schema.drop;
    process.env.DATABASE_URL = schema.url;
  });

  afterAll(async () => {
    const { getPool } = await import("@/lib/db");
    await getPool().end();
    await drop();
  });

  async function approvedEpisode(topic: string, google = false) {
    const { query } = await import("@/lib/db");
    const { createEpisode, getEpisode } = await import("@/pipeline/episodes");
    const { saveScript } = await import("@/pipeline/scripts");
    const { toDraft } = await import("@/pipeline/script/schema");
    const episode = await createEpisode({ topic, outline: "" });
    await saveScript(episode.id, toDraft(validSubmission()), { source: "generated", warnings: [], model: null, usage: null });
    await query("update episodes set status = 'approved' where id = $1", [episode.id]);
    // 아래 ManyMotions 경로 테스트는 ElevenLabs 를 고른 쇼츠로 돈다(기본은 Google).
    if (!google)
      await query("update episodes set voice_id = $2, voice_model = 'eleven_v3' where id = $1", [episode.id, ELEVEN[0].id]);
    return (await getEpisode(episode.id))!;
  }

  function fakeDeps(options: { replies: object[]; balances?: (number | null)[] }) {
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    const replies = [...options.replies];
    const balances = [...(options.balances ?? [4500, 4420])];
    const uploads: { pathname: string; bytes: number; contentType: string }[] = [];
    const deps: VoiceStepDeps = {
      editor: {
        callTool: async (name, args = {}) => {
          calls.push({ name, args });
          if (name === "video_editor_create_project") return { project_id: "vp_test" };
          return replies.shift() ?? { assistant_text: "더 이상 응답 없음", assets_created: [] };
        },
      },
      readBalance: async () => balances.shift() ?? null,
      put: async (pathname, body, contentType) => {
        uploads.push({ pathname, bytes: body.length, contentType });
        return { url: `https://blob.example/${pathname}` };
      },
      fetchImpl: (async () =>
        new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "audio/mpeg" } })) as unknown as typeof fetch,
      headersFor: () => undefined,
    };
    return { deps, calls, uploads };
  }

  const audioReply = {
    assistant_text: "내레이션 음성을 생성했습니다.",
    assets_created: [{ id: "va_1", kind: "audio", url: "https://v3b.fal.media/files/x/output.mp3" }],
  };

  it("고른 목소리로 만들고 Blob 에 옮긴 뒤 실제 차감액과 함께 저장한다", async () => {
    const { setVoiceSelection, getEpisode } = await import("@/pipeline/episodes");
    const { runVoiceStep } = await import("@/pipeline/steps/voice");
    const { listAssets } = await import("@/pipeline/assets");
    const episode = await approvedEpisode("내레이션");
    const voice = ELEVEN[4];
    await setVoiceSelection(episode.id, voice.id, "eleven_multilingual_v2");

    // 첫 응답이 확인 질문이면 한 번 더 지시한다.
    const { deps, calls, uploads } = fakeDeps({
      replies: [{ assistant_text: "진행할까요?", assets_created: [] }, audioReply],
    });
    const notes: string[] = [];
    const result = await runVoiceStep((await getEpisode(episode.id))!, { deps, progress: async (n) => void notes.push(n) });

    expect(result.credits).toBe(80);
    expect(calls.map((c) => c.name)).toEqual(["video_editor_create_project", "video_editor_instruct", "video_editor_instruct"]);
    expect(String(calls[1].args.instruction)).toContain(`voice_id ${voice.id}`);
    expect(String(calls[1].args.instruction)).toContain("eleven_multilingual_v2");
    expect(uploads).toEqual([
      { pathname: `episodes/${episode.id}/narration-${voice.id}.mp3`, bytes: 3, contentType: "audio/mpeg" },
    ]);
    expect(notes.at(-1)).toBe("내레이션 저장 · 80크레딧");

    const [asset] = await listAssets(episode.id, "voice");
    expect(asset).toMatchObject({
      kind: "voice",
      model: "eleven_multilingual_v2",
      credits: 80,
      mmJobId: "va_1",
      url: `https://blob.example/episodes/${episode.id}/narration-${voice.id}.mp3`,
    });
    expect(asset.meta).toMatchObject({ voiceId: voice.id, voiceName: voice.name, creditsEstimated: false, projectId: "vp_test" });

    // 이번 달 사용 크레딧에 반영된다.
    const { monthlyCredits } = await import("@/pipeline/credits");
    expect((await monthlyCredits()).used).toBe(80);
  });

  it("잔액을 못 읽으면 추정값으로 적고, 음성을 못 받으면 실패한다", async () => {
    const { runVoiceStep } = await import("@/pipeline/steps/voice");
    const { listAssets } = await import("@/pipeline/assets");
    const episode = await approvedEpisode("추정");

    const estimated = fakeDeps({ replies: [audioReply], balances: [null, null] });
    expect((await runVoiceStep(episode, { deps: estimated.deps })).credits).toBe(80);
    expect((await listAssets(episode.id, "voice"))[0].meta).toMatchObject({ creditsEstimated: true });

    const silent = fakeDeps({ replies: [{ assistant_text: "어떤 목소리를 쓸까요?" }, { assistant_text: "확인해 주세요" }] });
    await expect(runVoiceStep(episode, { deps: silent.deps })).rejects.toThrow(
      "내레이션 음성을 받지 못했습니다. 에이전트 답: 1) 어떤 목소리를 쓸까요? / 2) 확인해 주세요",
    );
  });

  it("이번 달 크레딧 한도를 넘으면 시작하지 않는다", async () => {
    const { query } = await import("@/lib/db");
    const { runVoiceStep } = await import("@/pipeline/steps/voice");
    const episode = await approvedEpisode("한도");
    await query("update settings set monthly_credit_limit = 100");
    const { deps, calls } = fakeDeps({ replies: [audioReply] });
    await expect(runVoiceStep(episode, { deps })).rejects.toThrow("크레딧 한도를 넘습니다");
    expect(calls).toHaveLength(0);
    await query("update settings set monthly_credit_limit = 4000");
  });

  it("설정의 목소리·음성 모델은 목록에 있는 값만 받는다", async () => {
    const { updateSettings } = await import("@/pipeline/settings");
    const base = { scriptModel: "", assistModel: "", videoModel: "", imageModel: "", monthlyCreditLimit: "4000" };
    await expect(updateSettings({ ...base, voice: "가짜", voiceModel: "" })).rejects.toThrow("목록에 없는 목소리");
    await expect(updateSettings({ ...base, voice: "", voiceModel: "tts-1" })).rejects.toThrow("목록에 없는 음성 모델");
    expect(await updateSettings({ ...base, voice: ELEVEN[1].id, voiceModel: "eleven_v3" })).toMatchObject({
      voice: ELEVEN[1].id,
      voiceModel: "eleven_v3",
    });
    // 제공처가 다른 짝은 받지 않는다(모델을 비우면 기본 Google 이라 ElevenLabs 목소리와 안 맞음).
    await expect(updateSettings({ ...base, voice: ELEVEN[1].id, voiceModel: "" })).rejects.toThrow("제공처가 다릅니다");
    await expect(updateSettings({ ...base, voice: DEFAULT_VOICE_ID, voiceModel: "eleven_v3" })).rejects.toThrow(
      "제공처가 다릅니다",
    );
    await updateSettings({ ...base, voice: "", voiceModel: "" });
  });

  it("기본(Google Chirp 3 HD)으로 만들어 Blob 에 두고, 크레딧 없이 글자 수를 남긴다", async () => {
    const { runVoiceStep, googleCharsThisMonth } = await import("@/pipeline/steps/voice");
    const { listAssets } = await import("@/pipeline/assets");
    const episode = await approvedEpisode("구글", true);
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
    const result = await runVoiceStep(episode, { googleDeps });
    expect(result.credits).toBe(0);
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
    const episode = await approvedEpisode("구글 한도", true);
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
    await expect(runVoiceStep(episode, { googleDeps })).rejects.toThrow("Google 음성 무료 한도를 넘습니다");
    expect(called).toBe(false);
  });
});
