import type Anthropic from "@anthropic-ai/sdk";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { fetchComments, fetchWatchStats } from "@/pipeline/providers/youtube-stats";
import { addDays, weekStartOf } from "@/pipeline/stats/report";
import { createMigratedSchema, testDatabaseUrl } from "./helpers/db";

const RACCOON = "UCaaaaaaaaaaaaaaaaaaaaaa";
const env = {
  YOUTUBE_CLIENT_ID: "a",
  YOUTUBE_CLIENT_SECRET: "b",
  YOUTUBE_REFRESH_TOKEN_RACCOON: "r1",
  YOUTUBE_API_KEY: "key",
};

/** 유튜브 응답 흉내. views 는 영상별 조회수(없는 영상은 지운 영상). */
function youtube(views: Record<string, number>, options: { analytics?: Response; comments?: Response } = {}) {
  return vi.fn<typeof fetch>(async (input) => {
    const url = new URL(String(input));
    if (url.host === "oauth2.googleapis.com") return Response.json({ access_token: "t" });
    if (url.host === "youtubeanalytics.googleapis.com")
      return (
        options.analytics?.clone() ??
        Response.json({
          columnHeaders: ["video", "views", "engagedViews", "averageViewDuration", "averageViewPercentage", "subscribersGained"].map((name) => ({ name })),
          rows: Object.entries(views).map(([id, count]) => [id, count, count / 2, 21, 71.24, 3]),
        })
      );
    if (url.pathname.endsWith("/channels"))
      return Response.json({ items: [{ id: RACCOON, snippet: { title: "라쿤" }, statistics: { subscriberCount: "120", viewCount: "9000" } }] });
    if (url.pathname.endsWith("/commentThreads"))
      return (
        options.comments?.clone() ??
        Response.json({
          items: [
            {
              id: `c-${url.searchParams.get("videoId")}`,
              snippet: { topLevelComment: { snippet: { textDisplay: "재밌어요", likeCount: 4, publishedAt: "2026-12-23T00:00:00Z", authorDisplayName: "누구" } } },
            },
          ],
        })
      );
    const ids = url.searchParams.get("id")!.split(",");
    return Response.json({
      items: ids.filter((id) => id in views).map((id) => ({ id, statistics: { viewCount: String(views[id]), likeCount: "7", commentCount: "1" } })),
    });
  });
}

describe("주 계산(한국 시간)", () => {
  it("월요일 0시(KST)에 새 주가 시작한다", () => {
    expect(weekStartOf(new Date("2026-12-27T14:59:00Z"))).toBe("2026-12-21");
    expect(weekStartOf(new Date("2026-12-27T15:00:00Z"))).toBe("2026-12-28");
    expect(addDays("2026-12-28", 7)).toBe("2027-01-04");
  });
});

describe("유튜브 성과 조회", () => {
  it("API 키를 주소에 넣지 않는다", async () => {
    const fetchImpl = youtube({ v1: 1 });
    await fetchComments("secret-key", "v1", fetchImpl);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(String(url)).not.toContain("secret-key");
    expect(init?.headers).toEqual({ "x-goog-api-key": "secret-key" });
  });

  it("영상이 많으면 50개씩 나눠 묻는다", async () => {
    const fetchImpl = youtube({});
    await fetchWatchStats("t", Array.from({ length: 51 }, (_, i) => `v${i}`), { from: "2026-12-01", to: "2026-12-25" }, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

describe.skipIf(!testDatabaseUrl)("성과 수집과 주간 보고서 (실제 DB, 가짜 유튜브·Claude)", () => {
  let drop: () => Promise<void>;
  const ids: Record<string, number> = {};

  beforeAll(async () => {
    const schema = await createMigratedSchema("stats");
    drop = schema.drop;
    process.env.DATABASE_URL = schema.url;
    const { query } = await import("@/lib/db");
    const { createEpisode, saveUpload } = await import("@/pipeline/episodes");
    await query("update channels set youtube_channel_id = case when slug = 'raccoon' then $1 end", [RACCOON]);
    for (const [videoId, at] of [
      ["old", "2026-12-10T12:00:00Z"],
      ["sunday", "2026-12-20T12:00:00Z"],
      ["fresh", "2026-12-23T12:00:00Z"],
      ["later", "2026-12-29T12:00:00Z"],
    ]) {
      const episode = await createEpisode({ topic: `주제 ${videoId}`, outline: "" });
      ids[videoId] = episode.id;
      await saveUpload(episode.id, videoId, "private", new Date(at));
    }
  });

  afterAll(async () => {
    const { getPool } = await import("@/lib/db");
    await getPool().end();
    await drop();
  });

  const collect = async (at: string, fetchImpl: typeof fetch, keys: Record<string, string> = env) => {
    const { collectStats } = await import("@/pipeline/stats/collect");
    return collectStats({ env: keys, fetchImpl, now: new Date(at) });
  };
  const reply = (body: unknown) =>
    vi.fn(async () => ({ model: "claude-sonnet-5-6", stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: "text", text: JSON.stringify(body) }] }) as unknown as Anthropic.Message);

  it("공개된 영상만 하루 한 줄 남기고, 예약 중인 영상은 묻지 않는다", async () => {
    const { query } = await import("@/lib/db");
    const fetchImpl = youtube({ old: 1000, sunday: 50 });
    expect(await collect("2026-12-20T18:17:00Z", fetchImpl)).toEqual([{ channel: expect.stringContaining("라쿤"), videos: 2, note: null }]);
    expect(fetchImpl.mock.calls.some(([url]) => /later|fresh/.test(String(url)))).toBe(false);
    expect(await query("select to_char(day, 'YYYY-MM-DD') as day, views::int, avg_view_pct::float as pct from video_stats order by views desc")).toEqual([
      { day: "2026-12-21", views: 1000, pct: 71.2 },
      { day: "2026-12-21", views: 50, pct: 71.2 },
    ]);
    expect(await query("select count(*)::int as count from video_comments")).toEqual([{ count: 2 }]);
  });

  it("첫 보고서는 지난 영상의 증가분을 모른다고 표시하고, 주가 끝나기 전에는 다음 것을 만들지 않는다", async () => {
    const { getReport, makeWeeklyReport } = await import("@/pipeline/stats/report");
    const send = reply({});
    expect(await makeWeeklyReport(send, new Date("2026-12-20T18:20:00Z"))).toMatchObject({ weekStart: "2026-12-14", error: expect.stringContaining("읽지 못했습니다") });
    expect((await getReport())!.channels[0]).toMatchObject({ gained: 50, partial: true, previousGained: null });
    expect(await makeWeeklyReport(send, new Date("2026-12-25T18:20:00Z"))).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("시청 지속률 권한이나 댓글 키가 없어도 조회수는 남기고 이유를 적는다", async () => {
    const { query } = await import("@/lib/db");
    const denied = Response.json({ error: { message: "Request had insufficient authentication scopes.", errors: [{ reason: "insufficientPermissions" }] } }, { status: 403 });
    const [result] = await collect("2026-12-27T18:17:00Z", youtube({ old: 1300, sunday: 90, fresh: 400 }, { analytics: denied }), { ...env, YOUTUBE_API_KEY: "" });
    expect(result.videos).toBe(3);
    expect(result.note).toContain("insufficientPermissions");
    expect(result.note).toContain("YOUTUBE_API_KEY");
    expect(await query("select avg_view_pct from video_stats where day = '2026-12-28' and avg_view_pct is not null")).toEqual([]);
    const { collectStatus } = await import("@/pipeline/stats/report");
    expect((await collectStatus())[0].note).toContain("insufficientPermissions");
  });

  it("지난주에 올린 쇼츠와 늘어난 조회수로 한 번만 보고서를 만든다", async () => {
    const { getReport, makeWeeklyReport } = await import("@/pipeline/stats/report");
    const summary = { headline: "조용한 한 주", points: ["p"], next: ["n"] };
    const send = reply(summary);
    const now = new Date("2026-12-27T18:20:00Z");
    expect(await makeWeeklyReport(send, now)).toEqual({ weekStart: "2026-12-21", channels: 1, error: null });
    const report = (await getReport())!;
    expect(report).toMatchObject({ weekStart: "2026-12-21", summary });
    const [channel] = report.channels;
    // 새 쇼츠 400 + (1300 - 1000) + (90 - 50)
    expect(channel).toMatchObject({ slug: "raccoon", gained: 740, partial: false, previousGained: null, subscribers: 120, subscribersGained: 0 });
    expect(channel.videos.map((video) => [video.videoId, video.isNew, video.gained])).toEqual([
      ["fresh", true, 400],
      ["old", false, 300],
      ["sunday", false, 40],
    ]);
    // 댓글 글은 보고서에 보관하지 않고 해설에만 넘긴다.
    expect(JSON.stringify(report.channels)).not.toContain("재밌어요");
    expect(JSON.stringify(send.mock.calls)).toContain("재밌어요");
    expect(await makeWeeklyReport(send, now)).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("해설을 못 써도 숫자는 남기고, 다음 주는 지난주와 비교한다", async () => {
    const { getReport, makeWeeklyReport, videoStandings } = await import("@/pipeline/stats/report");
    await collect("2027-01-03T18:17:00Z", youtube({ old: 1310, sunday: 90, fresh: 900, later: 30 }));
    const send = vi.fn(async () => {
      throw new Error("과부하");
    });
    expect(await makeWeeklyReport(send, new Date("2027-01-03T18:20:00Z"))).toEqual({ weekStart: "2026-12-28", channels: 1, error: "과부하" });
    const report = (await getReport("2026-12-28"))!;
    expect(report.summary).toBeNull();
    expect(report.channels[0]).toMatchObject({ gained: 10 + 500 + 30, previousGained: 740 });
    expect((await videoStandings()).map((video) => [video.videoId, video.views])).toEqual([["old", 1310], ["fresh", 900], ["sunday", 90], ["later", 30]]);
  });

  it("30일 동안 다시 확인하지 못한 댓글과, 유튜브에서 지운 영상을 정리해 알린다", async () => {
    const { query } = await import("@/lib/db");
    const [result] = await collect("2027-02-10T18:17:00Z", youtube({ old: 1400 }, { comments: Response.json({ items: [] }) }));
    expect(result).toMatchObject({ videos: 1 });
    expect(result.note).toContain(`#${ids.fresh}`);
    expect(await query("select 1 from video_comments")).toEqual([]);
  });

  it("인증이 안 되면 그 채널만 실패로 적고 끝까지 돈다", async () => {
    const [result] = await collect("2027-02-11T18:17:00Z", vi.fn<typeof fetch>(async () => Response.json({ error: "invalid_grant" }, { status: 400 })));
    expect(result).toMatchObject({ videos: 0, note: expect.stringContaining("invalid_grant") });
  });
});
