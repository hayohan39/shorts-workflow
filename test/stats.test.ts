import type Anthropic from "@anthropic-ai/sdk";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { fetchComments, fetchWatchStats } from "@/pipeline/providers/youtube-stats";
import { audienceOf, byCategory, dailyViews, diagnose, lastWeek } from "@/pipeline/stats/insights";
import { addDays, weekStartOf, type VideoStanding } from "@/pipeline/stats/report";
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

describe("성과 분석", () => {
  const video = (more: Partial<VideoStanding>): VideoStanding => ({
    episodeId: 1, videoId: "v", title: "t", channel: "raccoon", publishedAt: new Date(), views: 1000, likes: 0, comments: 0,
    engagedViews: 400, avgViewPct: 70, avgViewSeconds: 20, category: null, ...more,
  });

  it("하루 조회수는 앞 기록과의 차이다. 수집 전에 공개한 쇼츠의 첫 기록은 세지 않고, 새 쇼츠의 첫 기록은 모두 센다", () => {
    const old = { episodeId: 1, publishedDay: "2026-12-01" };
    const fresh = { episodeId: 2, publishedDay: "2026-12-26" };
    expect(
      dailyViews([
        { ...old, day: "2026-12-27", views: 130 },
        { ...old, day: "2026-12-25", views: 100 },
        { ...old, day: "2026-12-26", views: 120 },
        { ...fresh, day: "2026-12-27", views: 50 },
        { ...old, day: "2026-12-28", views: 125 }, // 유튜브가 조회수를 바로잡음
      ]),
    ).toEqual([
      { day: "2026-12-25", views: 20 },
      { day: "2026-12-26", views: 60 },
      { day: "2026-12-27", views: 0 },
    ]);
    expect(dailyViews([])).toEqual([]);
  });

  it("앞 7일은 7일이 다 있을 때만 비교한다", () => {
    const days = Array.from({ length: 13 }, (_, i) => ({ day: `d${i}`, views: i < 6 ? 1 : 2 }));
    expect(lastWeek(days)).toEqual({ value: 14, days: 7, previous: null });
    expect(lastWeek([{ day: "d", views: 5 }, ...days])).toEqual({ value: 14, days: 7, previous: 11 });
    expect(lastWeek([])).toEqual({ value: 0, days: 0, previous: null });
  });

  it("비율은 조회가 많은 쇼츠를 크게 세고, 집계 전인 쇼츠는 뺀다", () => {
    expect(audienceOf([video({}), video({ views: 100, engagedViews: 100, avgViewPct: 20 }), video({ engagedViews: null })])).toEqual({ stay: (500 / 1100) * 100, watch: 60 });
    expect(audienceOf([video({ engagedViews: 0 })])).toBeNull();
  });

  it("어디서 떠났는지 진단하고, 조회가 적으면 판단하지 않는다", () => {
    const label = (more: Partial<VideoStanding>) => diagnose(video(more)).label;
    expect(label({ engagedViews: 200 })).toBe("첫 화면에서 지나침");
    expect(label({ engagedViews: 0, avgViewPct: 0 })).toBe("첫 화면에서 지나침"); // 아무도 멈춰서 보지 않은 쇼츠
    expect(label({ avgViewPct: 28 })).toBe("중간에 넘김");
    expect(label({ avgViewPct: 124 })).toBe("끝까지 봄");
    expect(label({})).toBe("보통");
    expect(label({ views: 60, engagedViews: 8 })).toBe("판단하기 이름");
    expect(label({ engagedViews: null })).toBe("집계 전");
  });

  it("카테고리는 가운데 값으로 견주고, 하나뿐이면 보이지 않는다", () => {
    const list = [["성분", 10], ["성분", 30], ["성분", 9000], ["과학", 20], ["과학", 60], [null, 5]].map(([category, views]) => video({ category: category as string, views: views as number }));
    expect(byCategory(list)).toEqual([{ name: "과학", count: 2, median: 40 }, { name: "성분", count: 3, median: 30 }]);
    expect(byCategory(list.slice(0, 3))).toEqual([]);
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
    // 화면의 KPI: 12/28·1/4 기록의 차이가 전날 몫으로 잡힌다
    const { subscribersByChannel, viewsByChannel } = await import("@/pipeline/stats/insights");
    expect((await viewsByChannel()).get("raccoon")).toEqual([
      { day: "2026-12-27", views: 740 },
      { day: "2027-01-03", views: 540 },
    ]);
    expect((await subscribersByChannel()).get("raccoon")).toEqual({ now: 120, change: 0 });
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
