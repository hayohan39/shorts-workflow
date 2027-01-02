import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { audioProblems } from "@/pipeline/autopilot/media-check";
import { reviewFinal, reviewScript, reviewTopics } from "@/pipeline/autopilot/review";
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

  it("주제 검증에는 후보 대본·성과를 넘기고, 판단이 빠진 후보가 있으면 읽지 못한 것으로 본다", async () => {
    const verdict = { verdict: "pass", score: 12, reason: "좋다", fix: "" };
    const input = { candidates: [{ script, clips: ["Gull on a pole"], previous: "첫 문장을 줄인다" }, { script, clips: [], previous: null }], guide: "채널 설명", recentTitles: ["지난 편"], signals: ["많이 본 쇼츠: 까치"] };
    const send = vi.fn(async () => answer([{ no: 2, ...verdict, score: 7 }, { no: 1, ...verdict }]));
    expect((await reviewTopics(input, send as never)).map((item) => item.score)).toEqual([10, 7]);
    const text = JSON.stringify((send.mock.calls as unknown[][])[0][0]);
    for (const part of ["채널 설명", "지난 편", "까치", "후보 2", "장면 소재: Gull on a pole", "지난 점수와 지적: 첫 문장을 줄인다"]) expect(text).toContain(part);
    await expect(reviewTopics(input, (async () => answer([{ no: 1, ...verdict }])) as never)).rejects.toThrow("후보 2");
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
    await query("update channels set youtube_channel_id = 'UC' || rpad(slug, 22, 'x'), autopilot = slug in ('raccoon', 'saesae')");
  });

  afterAll(async () => {
    const { getPool } = await import("@/lib/db");
    await getPool().end();
    await drop();
  });

  const blocker = (scene: number, more: Partial<ReviewIssue> & { kind?: string } = {}) => ({ scene, severity: "blocker", problem: `문제 ${scene}`, fix: "a new prompt", ...more });

  /** 대본 점수, 또는 [주제성, 대본 점수] */
  type Verdict = number | [topic: number, score: number];
  const verdictsOf = (list: Verdict[]) =>
    list.map((verdict, index) => {
      const [topic, score] = typeof verdict === "number" ? [10, verdict] : verdict;
      return { no: index + 1, topic, score, reason: `이유 ${topic}/${score}`, fix: score < 7 ? "첫 문장을 바꾼다" : "" };
    });

  /** 단계는 결과만 남기는 가짜로, 리뷰 응답은 정해 둔 순서대로. 주제 검증은 topics 순서대로(없으면 모두 통과). */
  async function fake(reviews: unknown[][], topics: Verdict[][] = []) {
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
    const judged = [...topics];
    const create = vi.fn(async (params: { system: string; messages: { content: { text: string }[] }[] }) => {
      if (!params.system.includes("편성 책임자")) return answer(left.shift() ?? []);
      const count = params.messages[0].content[0].text.match(/^후보 \d+$/gm)!.length;
      return answer(verdictsOf(judged.shift() ?? Array<Verdict>(count).fill(7)));
    });
    // 기획안이 모자라면 추천을 부른다. 테스트에서는 추천이 아무것도 내지 못하는 것으로 하고 넣어 둔 기획안만 쓴다.
    const ideas = await import("@/pipeline/ideas/run");
    const { query } = await import("@/lib/db");
    vi.spyOn(ideas, "runIdeaRun").mockImplementation(async (id) => {
      await query("update idea_runs set status = 'done' where id = $1", [id]);
      return { ideas: [], costUsd: 0 };
    });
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
      ["voice", true],
      ["script", true],
      ["script", false],
      ["topic", true],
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
    await query("update channels set autopilot = false");
    expect(await planAutopilot(null)).toEqual([]); // 꺼져 있으면 만들지 않는다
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
    await query("update channels set autopilot = true where slug = 'saesae'"); // 다음 테스트를 위해
  });

  it("끝내 통과하지 못하면 올리지 않고 멈춘다", async () => {
    const { makeShort, publishShort } = await import("@/pipeline/autopilot/run");
    const { listRuns } = await import("@/pipeline/autopilot/store");
    const { getEpisode } = await import("@/pipeline/episodes");
    await addIdea("raccoon", "대본이 계속 막힘");
    const script = await fake([[blocker(1)], [blocker(1)], [blocker(1)]]);
    await expect(makeShort("raccoon", script.deps)).rejects.toThrow("사실 검토를 통과하지 못했습니다");
    const { droppedTopics } = await import("@/pipeline/autopilot/topics");
    expect((await droppedTopics("raccoon"))[0]).toMatchObject({ title: "대본이 계속 막힘", reason: expect.stringContaining("3번 통과하지 못했습니다") });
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
    // 어떤 소리 문제였는지 단계별 기록에 남는다
    const { listReviews } = await import("@/pipeline/autopilot/store");
    const [soundRun] = await listRuns("raccoon");
    expect((await listReviews(soundRun.episodeId!)).slice(0, 2).map((review) => [review.stage, review.passed, review.issues[0].problem])).toEqual([
      ["voice", false, "소리가 끊깁니다"],
      ["voice", false, "소리가 끊깁니다"],
    ]);

    await addIdea("raccoon", "검은 화면");
    const black = await fake([[]]);
    black.deps.media.checkFinal.mockResolvedValue(["3.0초부터 화면이 검습니다"]);
    await expect(makeShort("raccoon", black.deps)).rejects.toThrow("화면이 검습니다");
    const [blackRun] = await listRuns("raccoon");
    expect((await listReviews(blackRun.episodeId!))[0]).toMatchObject({ stage: "final", passed: false });
  });

  it("주제 3개를 비교해 통과한 것만 큐에 넣고, 다음부터는 새로 쓰지 않고 점수 높은 것부터 하나씩 만든다", async () => {
    const { makeShort } = await import("@/pipeline/autopilot/run");
    const { droppedTopics, parkedEpisodes, queuedTopics } = await import("@/pipeline/autopilot/topics");
    const { decide } = await import("@/pipeline/episodes");
    for (const title of ["심심한 주제", "고칠 주제", "좋은 주제"]) await addIdea("raccoon", title);
    // 최근 기획안부터 꺼낸다: 좋은(7점) · 고칠(5점 → 고쳐서 7점) · 심심한(주제성 2점이라 고치지 않고 탈락)
    const { deps, steps, create } = await fake([], [[7, 5, [2, 8]], [7]]);
    const first = (await makeShort("raccoon", deps))!;
    expect(steps.filter((step) => step === "script")).toHaveLength(4);
    expect((await queuedTopics("raccoon")).map((topic) => topic.title)).toEqual(["고칠 주제"]);
    const [dropped] = await droppedTopics("raccoon");
    expect(dropped).toMatchObject({ title: "심심한 주제", score: 2, reason: "이유 2/8" });
    const parked = await parkedEpisodes();
    expect(parked.waiting.size).toBe(1);
    expect(parked.dropped).toContain(dropped.episodeId);

    const { publishShort } = await import("@/pipeline/autopilot/run");
    await publishShort("raccoon", { handlers: deps.handlers, runUrl: null, now: deps.now });
    steps.length = 0;
    create.mockClear();
    const second = (await makeShort("raccoon", deps))!;
    expect(second.episodeId).not.toBe(first.episodeId);
    expect(steps).toEqual(["voice", "render 1·2·3·4", "compose"]);
    expect(create).toHaveBeenCalledTimes(1); // 완성 영상 리뷰만
    await publishShort("raccoon", { handlers: deps.handlers, runUrl: null, now: deps.now });
    expect(await queuedTopics("raccoon")).toEqual([]);

    // 탈락한 주제도 사람이 승인하면 숨기지 않는다
    await decide(dropped.episodeId, "approve-script");
    expect((await parkedEpisodes()).dropped).not.toContain(dropped.episodeId);
  });

  it("OK 가 없으면 6점 이상 중 가장 높은 하나를 쓴다. 고쳐서 점수가 내려가면 이전 대본으로 되돌린다", async () => {
    const { makeShort, publishShort } = await import("@/pipeline/autopilot/run");
    const { droppedLines, queuedTopics } = await import("@/pipeline/autopilot/topics");
    const { listReviews } = await import("@/pipeline/autopilot/store");
    const { latestScript, saveScript } = await import("@/pipeline/scripts");
    const { toDraft } = await import("@/pipeline/script/schema");
    const { getEpisode } = await import("@/pipeline/episodes");
    for (const title of ["낮은 주제", "괜찮은 주제"]) await addIdea("raccoon", title);
    const { deps } = await fake([], [[6, 5], [5, 5], [4, 6], [5, 4]]);
    const drafts = new Map<number, number>();
    deps.handlers.script = async (episode: Episode) => {
      const no = (drafts.get(episode.id) ?? 0) + 1;
      drafts.set(episode.id, no);
      await saveScript(episode.id, { ...toDraft(imageSubmission()), title: `대본 ${no}` }, { source: "generated", warnings: [], model: null, usage: null });
    };
    const run = (await makeShort("raccoon", deps))!;
    expect([...drafts.values()]).toEqual([4, 4]); // 처음 + 고쳐 쓰기 3번
    // 둘 다 6점까지 갔고, 먼저 넣은 쪽이 쓰인다. 6점이던 첫 대본이 최종 대본이다
    expect((await getEpisode(run.episodeId!))?.topic).toBe("괜찮은 주제");
    expect((await latestScript(run.episodeId!))?.title).toBe("대본 1");
    const topicReviews = (await listReviews(run.episodeId!)).filter((review) => review.stage === "topic");
    expect(topicReviews).toHaveLength(4);
    expect(topicReviews[0].issues[0].problem).toContain("고치기 전 6점보다 낮아 이전 대본을 씁니다");
    expect(await queuedTopics("raccoon")).toEqual([]);
    expect((await droppedLines("raccoon")).join("\n")).toContain("- 낮은 주제: 이유 10/6");
    await publishShort("raccoon", { handlers: deps.handlers, runUrl: null, now: deps.now });
  });

  it("모두 6점 미만이면 그날 새로 추천받고, 끝까지 없으면 그중 가장 높은 것으로 만든다. 주제성이 낮으면 고치지 않는다", async () => {
    const { makeShort, publishShort } = await import("@/pipeline/autopilot/run");
    const { draftingTopics, queuedTopics } = await import("@/pipeline/autopilot/topics");
    const { getEpisode } = await import("@/pipeline/episodes");
    for (let no = 9; no >= 1; no--) await addIdea("raccoon", `약한 주제 ${no}`);
    const { deps, steps } = await fake([], [[[3, 8], [3, 8], [3, 8]], [[3, 8], [5, 9], [3, 8]], [[4, 8], [4, 8], [4, 8]]]);
    const run = (await makeShort("raccoon", deps))!;
    expect(steps.filter((step) => step === "script")).toHaveLength(9);
    expect((await getEpisode(run.episodeId!))?.topic).toBe("약한 주제 5");
    expect([...(await queuedTopics("raccoon")), ...(await draftingTopics("raccoon"))]).toEqual([]);
    await publishShort("raccoon", { handlers: deps.handlers, runUrl: null, now: deps.now });
  });

  it("검증 중에 외부 서비스가 실패하면 주제를 버리지 않고 다음 실행에서 이어 한다", async () => {
    const { makeShort } = await import("@/pipeline/autopilot/run");
    const { draftingTopics } = await import("@/pipeline/autopilot/topics");
    await addIdea("raccoon", "이어서 할 주제");
    const broken = await fake([]);
    broken.create.mockRejectedValueOnce(new Error("과부하"));
    await expect(makeShort("raccoon", broken.deps)).rejects.toThrow("과부하");
    expect((await draftingTopics("raccoon")).map((topic) => topic.title)).toEqual(["이어서 할 주제"]);
    const next = await fake([]);
    await makeShort("raccoon", next.deps);
    expect(next.steps).toEqual(["voice", "render 1·2·3·4", "compose"]); // 이미 쓴 대본을 쓴다
    const { publishShort } = await import("@/pipeline/autopilot/run");
    await publishShort("raccoon", { handlers: next.deps.handlers, runUrl: null, now: next.deps.now });
  });

  it("자동 운전이 꺼진 채널(뚱이씨 시험 제작)은 영상까지만 만들고 올리지 않는다. 다루지 않을 주제는 심사에도 넘긴다", async () => {
    const { makeShort, publishShort } = await import("@/pipeline/autopilot/run");
    const { listRuns } = await import("@/pipeline/autopilot/store");
    const { getEpisode } = await import("@/pipeline/episodes");
    await addIdea("ttungi", "왜 왼쪽으로 누워 자라고 할까");
    const { deps, create } = await fake([]);
    const run = (await makeShort("ttungi", deps))!;
    expect(run.status).toBe("review");
    expect((await getEpisode(run.episodeId!))?.status).toBe("video_review");
    expect(await publishShort("ttungi", { handlers: deps.handlers, runUrl: null, now: deps.now })).toBeNull();
    expect(deps.handlers.upload).not.toHaveBeenCalled();
    expect((await listRuns("ttungi"))[0].status).toBe("review");
    const sent = create.mock.calls.map(([params]) => JSON.stringify(params.messages));
    expect(sent.filter((text) => text.includes("유산·사산·난임"))).toHaveLength(2); // 주제 심사와 사실 검토
  });

  it("돈을 쓰기 전에 저장소를 확인하고, 만들다 외부 문제로 멈추면 주제를 큐에 되돌려 이어 만든다", async () => {
    const { makeShort, publishShort } = await import("@/pipeline/autopilot/run");
    const { queuedTopics } = await import("@/pipeline/autopilot/topics");
    await addIdea("raccoon", "되돌아올 주제");
    const { deps, steps, create } = await fake([]);
    await expect(makeShort("raccoon", { ...deps, checkStorage: async () => Promise.reject(new Error("저장소가 막혔습니다")) })).rejects.toThrow("저장소가 막혔습니다");
    expect(steps).toEqual([]);
    expect(create).not.toHaveBeenCalled();

    const compose = deps.handlers.compose;
    deps.handlers.compose = async () => Promise.reject(new Error("잠시 안 됨"));
    await expect(makeShort("raccoon", deps)).rejects.toThrow("잠시 안 됨");
    expect((await queuedTopics("raccoon")).map((topic) => topic.title)).toEqual(["되돌아올 주제"]);
    deps.handlers.compose = compose;
    steps.length = 0;
    await makeShort("raccoon", deps);
    expect(steps).toEqual(["voice", "render ", "compose"]); // 대본과 장면은 그대로 쓴다
    await publishShort("raccoon", { handlers: deps.handlers, runUrl: null, now: deps.now });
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

    // 저장한 파일이 없어진 쇼츠(저장소 이전)는 새로 찾지 않고 고른 소재를 다시 저장해 채운다
    const { requeueTopic } = await import("@/pipeline/autopilot/topics");
    await query("delete from assets where episode_id = $1", [run.episodeId]);
    await query("update clip_candidates set blob_url = null, adopted_at = null where id = any($1)", [ids]);
    await query("update autopilot_runs set status = 'failed' where id = $1", [run.id]);
    await requeueTopic(run.episodeId!);
    const again = await fake([[]]);
    expect(await makeShort("saesae", again.deps)).toMatchObject({ episodeId: run.episodeId });
    expect((await listAssets(run.episodeId!, "image")).map((asset) => asset.meta.title).sort()).toEqual(["Owl 1", "Owl 2", "Owl 3", "Owl 4"]);

    // 탈락하면 소재를 풀에 돌려준다. 이미 다른 쇼츠가 쓴 소재(Owl 1)는 그대로 둔다
    const { publishShort } = await import("@/pipeline/autopilot/run");
    await publishShort("saesae", { handlers: deps.handlers, runUrl: null, now: deps.now });
    await transaction(async (client) => {
      for (const name of ["Owl 5", "Owl 6", "Owl 7"]) await insertClip(client, pool, photo(name), null, new Date());
    });
    const more = (await listClips(pool)).map((item) => item.id).filter((id) => !ids.includes(id));
    await addIdea("saesae", "탈락할 이야기", [ids[0], ...more]);
    await expect(makeShort("saesae", (await fake([[blocker(1)], [blocker(1)], [blocker(1)]])).deps)).rejects.toThrow("사실 검토를 통과하지 못했습니다");
    const free = await query<{ id: number }>("select id from clip_candidates where collection_id = $1 and pool_used_at is null order by id", [pool]);
    expect(free.map((row) => row.id)).toEqual(more.sort((x, y) => x - y));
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
