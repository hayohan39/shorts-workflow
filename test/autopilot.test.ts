import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { audioProblems } from "@/pipeline/autopilot/media-check";
import { reviewFinal, reviewScript } from "@/pipeline/autopilot/review";
import { isDue, nextSlot } from "@/pipeline/autopilot/schedule";
import type { ReviewIssue } from "@/pipeline/autopilot/store";
import type { Episode } from "@/pipeline/episodes";
import type { ClipCandidate } from "@/pipeline/clips/types";
import { clip } from "./helpers/clips";
import { createMigratedSchema, testDatabaseUrl } from "./helpers/db";
import { imageSubmission, validSubmission } from "./helpers/script";

const kst = (text: string) => new Date(`${text}+09:00`);

describe("공개 시각", () => {
  it("마지막 공개일에서 이틀 뒤 저녁 9시(한국 시간)", () => {
    expect(nextSlot(kst("2026-12-27T21:25:00"), 2, 21, kst("2026-12-26T06:07:00").getTime())).toEqual(kst("2026-12-29T21:00:00"));
    // 새벽에 올린 것도 한국 날짜로 센다(UTC 로는 전날)
    expect(nextSlot(kst("2026-12-26T08:34:00"), 2, 21, kst("2026-12-26T09:00:00").getTime())).toEqual(kst("2026-12-28T21:00:00"));
  });

  it("늦었으면 맞출 수 있는 가장 이른 저녁, 만들 시간이 모자라면 다음 날", () => {
    const last = kst("2026-12-01T21:00:00");
    expect(nextSlot(last, 2, 21, kst("2026-12-26T06:07:00").getTime())).toEqual(kst("2026-12-26T21:00:00"));
    expect(nextSlot(last, 2, 21, kst("2026-12-26T19:00:00").getTime())).toEqual(kst("2026-12-27T21:00:00"));
    expect(nextSlot(null, 2, 21, kst("2026-12-26T06:07:00").getTime())).toEqual(kst("2026-12-26T21:00:00"));
  });

  it("공개 전날 아침부터 만든다(실패하면 당일 아침 한 번 더)", () => {
    const slot = kst("2026-12-29T21:00:00");
    expect(isDue(slot, kst("2026-12-27T06:07:00").getTime())).toBe(false);
    expect(isDue(slot, kst("2026-12-28T06:07:00").getTime())).toBe(true);
    expect(isDue(slot, kst("2026-12-29T06:07:00").getTime())).toBe(true);
  });
});

describe("소리 검사", () => {
  const log = (mean: string, silences: [number, number][] = []) =>
    [...silences.map(([end, d]) => `[silencedetect @ 0x1] silence_end: ${end} | silence_duration: ${d}`), `[Parsed_volumedetect_1 @ 0x2] mean_volume: ${mean} dB`].join("\n");
  it("너무 작거나 중간에 끊긴 소리를 찾고, 끝의 여백은 넘어간다", () => {
    expect(audioProblems(log("-16.2"), 30)).toEqual([]);
    expect(audioProblems(log("-16.2", [[30, 1.6]]), 30)).toEqual([]);
    expect(audioProblems(log("-16.2", [[12.5, 2.5]]), 30)).toEqual(["10.0초부터 2.5초 동안 소리가 끊깁니다"]);
    expect(audioProblems(log("-52.0"), 30)[0]).toContain("너무 작거나");
    expect(audioProblems("", 30)[0]).toContain("너무 작거나");
  });
});

const answer = (issues: unknown) => ({
  model: "claude-sonnet-5-6",
  stop_reason: "end_turn",
  usage: { input_tokens: 1000, output_tokens: 100 },
  content: [{ type: "text", text: typeof issues === "string" ? issues : JSON.stringify({ issues }) }],
});

describe("AI 리뷰 요청", () => {
  const script = { ...imageSubmission(), description: "설명", warnings: [], tags: [] };

  it("대본 리뷰에는 근거·소재·최근 제목을 넘기고, 없는 장면 번호는 전체로 본다", async () => {
    const send = vi.fn(async () => answer([{ scene: 0, severity: "minor", problem: "p", fix: "f" }]));
    const issues = await reviewScript({ script, topic: "주제", guide: "지침", clips: ["Barn Owl"], recentTitles: ["지난 편"] }, send as never);
    expect(issues).toEqual([{ scene: null, severity: "minor", problem: "p", fix: "f" }]);
    const text = JSON.stringify((send.mock.calls as unknown[][])[0][0]);
    for (const part of ["완치율 37% 대 19%", 'Barn Owl', "지난 편", "지침"]) expect(text).toContain(part);
  });

  it("읽을 수 없는 응답은 통과로 보지 않는다", async () => {
    const input = { script, frames: [], clipScenes: [], character: null };
    await expect(reviewFinal(input, (async () => answer("죄송합니다")) as never)).rejects.toThrow("읽지 못했습니다");
    await expect(reviewFinal(input, (async () => answer("{}")) as never)).rejects.toThrow("읽지 못했습니다");
  });
});

describe.skipIf(!testDatabaseUrl)("자동 운전 (실제 DB)", () => {
  let drop: () => Promise<void>;

  beforeAll(async () => {
    const schema = await createMigratedSchema("autopilot");
    drop = schema.drop;
    process.env.DATABASE_URL = schema.url;
    const { query } = await import("@/lib/db");
    await query("update channels set youtube_channel_id = 'UC' || rpad(slug, 22, 'x')");
  });

  afterAll(async () => {
    const { getPool } = await import("@/lib/db");
    await getPool().end();
    await drop();
  });

  const blocker = (scene: number, more: Partial<ReviewIssue> & { kind?: string } = {}) => ({ scene, severity: "blocker", problem: `문제 ${scene}`, fix: "a new prompt", ...more });

  /** 단계는 결과만 남기는 가짜로, 리뷰 응답은 정해 둔 순서대로. */
  async function fake(reviews: unknown[][]) {
    const { saveScript, latestScript } = await import("@/pipeline/scripts");
    const { toDraft } = await import("@/pipeline/script/schema");
    const { listAssets, saveAsset } = await import("@/pipeline/assets");
    const { scenesDone, redoPrompts } = await import("@/pipeline/steps/render");
    const { saveUpload } = await import("@/pipeline/episodes");
    const steps: string[] = [];
    const prompts: string[] = [];
    const left = [...reviews];
    const base = (episode: Episode) => ({ episodeId: episode.id, credits: 0, sceneNo: null as number | null });
    const handlers = {
      script: async (episode: Episode) => {
        steps.push("script");
        const draft = toDraft(episode.route === "ai" ? imageSubmission() : validSubmission());
        await saveScript(episode.id, draft, { source: "generated", warnings: [], model: null, usage: null });
      },
      voice: async (episode: Episode) => {
        steps.push("voice");
        await saveAsset({ ...base(episode), kind: "voice", model: "chirp3-hd", url: "https://blob.test/n.mp3", meta: {} });
      },
      render: async (episode: Episode) => {
        const script = (await latestScript(episode.id))!;
        const assets = await listAssets(episode.id);
        const [done, redo] = [scenesDone(assets, script.version), redoPrompts(assets, script.version)];
        const todo = script.scenes.filter((scene) => !done.has(scene.no));
        steps.push(`render ${todo.map((scene) => scene.no).join("·")}`);
        for (const scene of todo) {
          prompts.push(redo.get(scene.no) ?? scene.prompt);
          await saveAsset({ ...base(episode), sceneNo: scene.no, kind: "image", model: "gemini", url: "https://blob.test/i.jpg", meta: { scriptVersion: script.version } });
        }
      },
      compose: async (episode: Episode) => {
        steps.push("compose");
        await saveAsset({ ...base(episode), kind: "final", model: null, url: "https://blob.test/f.mp4", meta: { scriptVersion: 1, seconds: 30 } });
      },
      upload: vi.fn(async (episode: Episode) => {
        steps.push(`upload ${episode.uploadPrivacy} ${episode.scheduledAt?.toISOString()}`);
        await saveUpload(episode.id, "vid", "private", episode.scheduledAt);
      }),
    };
    const create = vi.fn(async () => answer(left.shift() ?? []));
    const deps = {
      handlers,
      send: vi.fn(),
      create: create as never,
      adapters: [],
      adopt: { put: async (name: string) => ({ url: `https://blob.test/${name}` }), convert: async () => {}, convertImage: async (_: string, out: string) => (await import("node:fs/promises")).writeFile(out, "jpg") },
      runUrl: "https://github.test/run",
      log: () => {},
      now: () => kst("2026-12-26T06:07:00").getTime(),
      media: { checkNarration: vi.fn(async () => [] as string[]), checkFinal: vi.fn(async () => [] as string[]), sceneFrames: async () => [], download: async () => {} },
    };
    return { deps, steps, prompts, create };
  }

  async function addIdea(channel: string, title: string, clipIds: number[] | null = null) {
    const { query } = await import("@/lib/db");
    await query(
      `insert into ideas (channel, category_id, title, hook, outline, reason, target_seconds, clip_ids)
        values ($1, (select min(id) from channel_categories where channel = $1), $2, '왜일까?', '하나', '', 30, $3)`,
      [channel, title, clipIds],
    );
  }

  it("생성형: 대본 리뷰에서 막히면 지적을 넣어 다시 쓰고, 막힌 장면만 다시 만든 뒤 예약 공개로 올린다", async () => {
    const { makeShort, publishShort } = await import("@/pipeline/autopilot/run");
    const { listReviews, listRuns, autopilotEpisodeIds } = await import("@/pipeline/autopilot/store");
    const { query } = await import("@/lib/db");
    const { getEpisode } = await import("@/pipeline/episodes");
    await addIdea("raccoon", "첫 주제");
    const { deps, steps, prompts } = await fake([[blocker(2)], [{ ...blocker(3), severity: "minor" }], [blocker(3, { kind: "distorted" })], []]);

    const run = (await makeShort("raccoon", deps))!;
    expect(run.status).toBe("ready");
    expect(steps).toEqual(["script", "script", "voice", "render 1·2·3·4", "compose", "render 3", "compose"]);
    expect(prompts.at(-1)).toBe("a new prompt");
    const [note] = await query<{ reviewer_note: string }>("select reviewer_note from scripts where episode_id = $1 and version = 1", [run.episodeId]);
    expect(note.reviewer_note).toBe("- 장면 2: 문제 2 → a new prompt");
    expect((await listReviews(run.episodeId!)).map((review) => [review.stage, review.passed])).toEqual([
      ["final", true],
      ["final", false],
      ["script", true],
      ["script", false],
    ]);
    expect(await autopilotEpisodeIds()).toContain(run.episodeId);
    expect(await getEpisode(run.episodeId!)).toMatchObject({ status: "ready", topic: "첫 주제" });

    const options = { handlers: deps.handlers, runUrl: null, now: deps.now };
    expect(await publishShort("raccoon", options)).toEqual({ episodeId: run.episodeId, publishAt: kst("2026-12-26T21:00:00") });
    expect(steps.at(-1)).toBe("upload private 2026-12-26T12:00:00.000Z");
    expect((await listRuns("raccoon"))[0].status).toBe("scheduled");
    expect(await publishShort("raccoon", options)).toBeNull(); // 두 번 올리지 않는다
  });

  it("다음 공개는 이틀 뒤로 잡히고, 때가 되기 전에는 만들지 않는다. 월 한도·연속 실패면 쉰다", async () => {
    const { planAutopilot } = await import("@/pipeline/autopilot/plan");
    const { updateAutopilot } = await import("@/pipeline/channels");
    const { startRun, updateRun } = await import("@/pipeline/autopilot/store");
    const { query } = await import("@/lib/db");
    const plan = async (at: string) => (await planAutopilot(null, kst(at).getTime()))[0];
    expect(await planAutopilot(null)).toEqual([]); // 기본은 꺼짐
    const settings = { enabled: true, everyDays: 2, hour: 21, monthlyUsd: 10, voiceId: "ko-KR-Chirp3-HD-Gacrux", subtitleFont: 80, narrationSpeed: 1.2 };
    // 자막 크기·배속은 채널 설정과 같은 값이다.
    expect(await updateAutopilot("raccoon", settings)).toMatchObject({ subtitleFont: 80, narrationSpeed: 1.2 });
    expect((await plan("2026-12-26T12:00:00")).make).toBe(false);
    expect((await plan("2026-12-27T06:07:00")).make).toBe(true);
    await expect(updateAutopilot("music", settings)).rejects.toThrow("음악형");
    await expect(updateAutopilot("raccoon", { ...settings, everyDays: 0 })).rejects.toThrow("주기");
    await expect(updateAutopilot("raccoon", { ...settings, subtitleFont: 10 })).rejects.toThrow("자막 크기");
    await expect(updateAutopilot("raccoon", { ...settings, narrationSpeed: 3 })).rejects.toThrow("배속");

    for (let i = 0; i < 3; i++) await updateRun((await startRun("raccoon", new Date(), null))!.id, { status: "failed", error: "x" });
    expect(await plan("2026-12-27T06:07:00")).toMatchObject({ make: false, reason: expect.stringContaining("3번 연달아 실패") });
    await updateAutopilot("raccoon", settings); // 다시 저장하면 이어서 한다
    expect((await plan("2026-12-27T06:07:00")).make).toBe(true);

    await query("insert into usage_events (kind, provider, channel, usd) values ('script', 'anthropic', 'raccoon', 10)");
    expect((await plan("2026-12-27T06:07:00")).reason).toContain("한도 $10");
    expect((await planAutopilot("raccoon"))[0].make).toBe(false); // 직접 눌러도 한도는 지킨다
    await query("delete from usage_events where usd = 10");
  });

  it("끝내 통과하지 못하면 올리지 않고 멈춘다", async () => {
    const { makeShort, publishShort } = await import("@/pipeline/autopilot/run");
    const { listRuns } = await import("@/pipeline/autopilot/store");
    const { getEpisode } = await import("@/pipeline/episodes");
    await addIdea("raccoon", "대본이 계속 막힘");
    const script = await fake([[blocker(1)], [blocker(1)], [blocker(1)]]);
    await expect(makeShort("raccoon", script.deps)).rejects.toThrow("AI 리뷰를 3번 통과하지 못했습니다");
    expect(script.steps).toEqual(["script", "script", "script"]);

    await addIdea("raccoon", "영상이 계속 막힘");
    const video = await fake([[], [blocker(1, { kind: "mismatch" })], [blocker(1, { kind: "mismatch" })], [blocker(1, { kind: "mismatch" })]]);
    await expect(makeShort("raccoon", video.deps)).rejects.toThrow("완성 영상이 AI 리뷰를 통과하지 못했습니다");
    const [failed] = await listRuns("raccoon");
    expect(failed).toMatchObject({ status: "failed", error: expect.stringContaining("장면 1: 문제 1") });
    // 만든 것은 영상 검토 상태로 남아 사람이 이어서 고칠 수 있다
    expect((await getEpisode(failed.episodeId!))?.status).toBe("video_review");
    expect(await publishShort("raccoon", { handlers: video.deps.handlers, runUrl: null })).toBeNull();

    await addIdea("raccoon", "자막 문제");
    const caption = await fake([[], [blocker(1, { kind: "caption" })]]);
    await expect(makeShort("raccoon", caption.deps)).rejects.toThrow("스스로 고칠 수 없는 문제");
    await addIdea("raccoon", "소리 문제");
    const sound = await fake([[]]);
    sound.deps.media.checkNarration.mockResolvedValue(["소리가 끊깁니다"]);
    await expect(makeShort("raccoon", sound.deps)).rejects.toThrow("내레이션이 이상합니다");
    expect(sound.steps).toEqual(["script", "voice", "voice"]);
  });

  it("업로드에 실패하면 다음 실행에서 새로 만들지 않고 그 영상부터 올린다", async () => {
    const { makeShort, publishShort } = await import("@/pipeline/autopilot/run");
    await addIdea("raccoon", "업로드 실패");
    const { deps, steps } = await fake([]);
    const made = (await makeShort("raccoon", deps))!;
    deps.handlers.upload.mockRejectedValueOnce(new Error("토큰 만료"));
    const options = { handlers: deps.handlers, runUrl: null, now: deps.now };
    await expect(publishShort("raccoon", options)).rejects.toThrow("토큰 만료");
    steps.length = 0;
    expect((await makeShort("raccoon", deps))?.episodeId).toBe(made.episodeId);
    expect(steps).toEqual([]);
    expect((await publishShort("raccoon", options))?.episodeId).toBe(made.episodeId);
  });

  it("도는 중이면 겹쳐 시작하지 않고, 끊긴 실행은 단계까지 실패로 적는다", async () => {
    const { abortShort, makeShort } = await import("@/pipeline/autopilot/run");
    const { listRuns, startRun, updateRun } = await import("@/pipeline/autopilot/store");
    const { createEpisode, getEpisode, startStep } = await import("@/pipeline/episodes");
    const run = (await startRun("raccoon", new Date(), null))!;
    const episode = await createEpisode({ topic: "끊김", outline: "" });
    await startStep(episode.id, "script", null);
    await updateRun(run.id, { episodeId: episode.id });
    expect(await makeShort("raccoon", { ...(await fake([])).deps, now: Date.now })).toBeNull();
    await abortShort("raccoon", await listRuns("raccoon"), "중단");
    expect((await listRuns("raccoon"))[0]).toMatchObject({ status: "failed", error: "중단" });
    expect((await getEpisode(episode.id))?.status).toBe("failed");
  });

  it("편집형: 저장한 소재로 장면을 채우고, 자동 구도가 자른 장면은 원본 전체로 바꿔 다시 합성한다", async () => {
    const { makeShort } = await import("@/pipeline/autopilot/run");
    const { query, transaction } = await import("@/lib/db");
    const { insertClip, listClips } = await import("@/pipeline/clips/store");
    const { listAssets } = await import("@/pipeline/assets");
    const [{ id: pool }] = await query<{ id: number }>(
      "insert into clip_collections (kind, channel, topic, status) values ('pool', 'saesae', '풀', 'done') returning id",
    );
    const photo = (title: string): ClipCandidate => clip({ media: "image", durationSec: null, width: 1600, height: 1200, title });
    await transaction(async (client) => {
      for (const name of ["Owl 1", "Owl 2", "Owl 3", "Owl 4"]) await insertClip(client, pool, photo(name), null, new Date());
    });
    const ids = (await listClips(pool)).map((item) => item.id);
    await addIdea("saesae", "사라진 소재", [999999]);
    await query("update ideas set status = 'saved' where title = '사라진 소재'"); // 먼저 고르지만 만들 수 없다
    await addIdea("saesae", "올빼미 이야기", ids);
    const { deps, steps } = await fake([[], [blocker(2, { kind: "cropped" })], []]);
    const detect = async () => ({ width: 0.5, height: 0.5, points: [{ x: 0.5, y: 0.5 }] });
    const run = (await makeShort("saesae", { ...deps, adopt: { ...deps.adopt, detect } }))!;
    expect(steps).toEqual(["script", "voice", "compose", "compose"]);
    const scenes = (await listAssets(run.episodeId!, "image")).sort((a, b) => a.sceneNo! - b.sceneNo!);
    expect(scenes.map((asset) => [asset.meta.title, asset.meta.framing])).toEqual([["Owl 1", undefined], ["Owl 2", "whole"], ["Owl 3", undefined], ["Owl 4", undefined]]);
    const [skipped] = await query<{ status: string }>("select status from ideas where title = '사라진 소재'");
    expect(skipped.status).toBe("discarded");
  });

  it("내레이션은 쇼츠에서 고른 목소리, 없으면 채널 목소리를 쓴다", async () => {
    const { runVoiceStep } = await import("@/pipeline/steps/voice");
    const { createEpisode } = await import("@/pipeline/episodes");
    const { saveScript } = await import("@/pipeline/scripts");
    const { toDraft } = await import("@/pipeline/script/schema");
    const episode = await createEpisode({ topic: "목소리", outline: "", channel: "saesae", route: "clips" });
    await saveScript(episode.id, toDraft(validSubmission()), { source: "generated", warnings: [], model: null, usage: null });
    const synthesize = vi.fn(async () => Buffer.from("mp3"));
    const deps = { synthesize, put: async () => ({ url: "https://blob.test/v.mp3" }) };
    await runVoiceStep(episode, { deps });
    await runVoiceStep({ ...episode, voiceId: "ko-KR-Chirp3-HD-Puck" }, { deps });
    expect((synthesize.mock.calls as unknown as [{ voiceName: string }][]).map(([input]) => input.voiceName)).toEqual(["ko-KR-Chirp3-HD-Aoede", "ko-KR-Chirp3-HD-Puck"]);
  });
});
