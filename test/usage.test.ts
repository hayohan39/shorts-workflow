import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { daysBetween, fillDays, groupOf, parseRange, rangeStartDay, seoulDay } from "@/pipeline/usage";
import { createMigratedSchema, testDatabaseUrl } from "./helpers/db";

describe("사용량 기간·날짜", () => {
  // 2026-12-16 00:30 KST = 12-15 15:30 UTC
  const now = new Date("2026-12-15T15:30:00Z");

  it("한국 날짜로 센다", () => {
    expect(seoulDay(now)).toBe("2026-12-16");
    expect(rangeStartDay("month", now)).toBe("2026-12-01");
    expect(rangeStartDay("30d", now)).toBe("2026-11-17");
    expect(rangeStartDay("all", now)).toBeNull();
  });

  it("모르는 기간은 이번 달", () => {
    expect(parseRange("30d")).toBe("30d");
    expect(parseRange(["all"])).toBe("month");
    expect(parseRange("x")).toBe("month");
    expect(parseRange(undefined)).toBe("month");
  });

  it("빈 날도 채우고 작업을 갈래로 묶는다", () => {
    expect(daysBetween("2026-11-29", "2026-12-02")).toEqual(["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"]);
    const days = fillDays(
      [
        { day: "2026-12-01", kind: "scene_image", usd: "0.1" },
        { day: "2026-12-01", kind: "music_image", usd: 0.2 },
        { day: "2026-12-01", kind: "narration", usd: 0 },
        { day: "2026-12-03", kind: "music_title", usd: "0.001" },
        { day: "2026-11-01", kind: "script", usd: "9" }, // 기간 밖
      ],
      "2026-12-01",
      "2026-12-03",
    );
    expect(days.map((day) => day.day)).toEqual(["2026-12-01", "2026-12-02", "2026-12-03"]);
    expect(days[0].groups.image).toBeCloseTo(0.3);
    expect(days[0].usd).toBeCloseTo(0.3);
    expect(days[1]).toEqual({ day: "2026-12-02", groups: {}, usd: 0 });
    expect(days[2].groups).toEqual({ assist: 0.001 });
    expect(groupOf("narration")).toBeNull();
  });
});

describe.skipIf(!testDatabaseUrl)("사용량 기록·집계 (실제 DB)", () => {
  let drop: () => Promise<void>;

  beforeAll(async () => {
    let url = "";
    ({ url, drop } = await createMigratedSchema("usage"));
    process.env.DATABASE_URL = url;
  });

  afterAll(async () => {
    const { getPool } = await import("@/lib/db");
    await getPool().end();
    await drop();
  });

  it("Claude 응답마다 토큰·비용을 남기고 에피소드의 채널을 채운다", async () => {
    const { createEpisode } = await import("@/pipeline/episodes");
    const { meterClaude, recordUsage, usageReport } = await import("@/pipeline/usage");
    const episode = await createEpisode({ topic: "사용량", outline: "" });
    const response = {
      model: "claude-haiku-5-5",
      usage: {
        input_tokens: 1000,
        output_tokens: 2000,
        cache_read_input_tokens: 500,
        cache_creation_input_tokens: 0,
        server_tool_use: { web_search_requests: 2 },
      },
    };
    const inner = vi.fn<(params: { q: string }) => Promise<typeof response>>().mockResolvedValue(response);
    const send = meterClaude(inner, { kind: "script", episodeId: episode.id });
    expect(await send({ q: "x" })).toBe(response);
    expect(inner).toHaveBeenCalledWith({ q: "x" });
    await recordUsage({ kind: "scene_video", provider: "gemini", model: "gemini:v", episodeId: episode.id, units: 8, usd: 0.56 });
    await recordUsage({ kind: "ideas", provider: "anthropic", channel: "raccoon", usd: 0.01 });

    const report = await usageReport("month");
    expect(report.totals).toMatchObject({ calls: 3, inputTokens: 1500, outputTokens: 2000, webSearches: 2, videoSeconds: 8 });
    expect(report.totals.geminiUsd).toBeCloseTo(0.56);
    // 1000×0.1 + 500×0.01 + 2000×0.5 (/1M) + 검색 2회 × $0.01
    expect(report.kinds.find((kind) => kind.kind === "script")?.usd).toBeCloseTo(0.021105, 6);
    expect(report.kinds.find((kind) => kind.kind === "ideas")).toMatchObject({ untracked: 1 });
    expect(report.channels).toEqual([expect.objectContaining({ channel: "raccoon", calls: 3 })]);
    expect(report.episodes).toEqual([expect.objectContaining({ id: episode.id })]);
    expect(report.days.at(-1)?.usd).toBeCloseTo(report.totals.usd);
    expect(report.anthropicBilled).toBeNull();

    await recordUsage({ kind: "scene_image", provider: "gemini", episodeId: episode.id, units: 1, usd: 0.1 });
    await recordUsage({ kind: "scene_video", provider: "gemini", episodeId: episode.id, units: 5, usd: 0.35 });
    const updated = await usageReport("month");
    expect(updated.videoEpisodes).toEqual([
      expect.objectContaining({ id: episode.id, calls: 2, seconds: 13, usd: 0.91 }),
    ]);
  });

  it("기록이 실패해도 호출은 그대로 끝난다", async () => {
    const { recordUsage } = await import("@/pipeline/usage");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(recordUsage({ kind: "script", provider: "anthropic", usd: -1 })).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("사용량 기록 실패(script)"));
    warn.mockRestore();
  });
});
