import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMigratedSchema, testDatabaseUrl } from "./helpers/db";

describe.skipIf(!testDatabaseUrl)("모델 조회·설정 (실제 DB)", () => {
  let drop: () => Promise<void>;

  beforeAll(async () => {
    const schema = await createMigratedSchema("probe");
    drop = schema.drop;
    process.env.DATABASE_URL = schema.url;
  });

  afterAll(async () => {
    const { getPool } = await import("@/lib/db");
    await getPool().end();
    await drop();
  });

  it("조회 요청 → 시작 → 완료, 진행 중에는 중복 요청을 받지 않는다", async () => {
    const { finishProbe, latestSuccessfulProbe, requestProbe, startProbe } = await import("@/pipeline/probe");
    const requested = await requestProbe();
    expect(requested).toMatchObject({ state: "pending" });
    expect(await requestProbe()).toBeNull();

    const started = await startProbe("https://example.test/run/9");
    expect(started).toMatchObject({ id: requested!.id, state: "running", runUrl: "https://example.test/run/9" });

    await finishProbe(started.id, { claudeModels: [{ id: "claude-opus-5-5", label: "Claude Opus 5.5" }] });
    const saved = await latestSuccessfulProbe();
    expect(saved).toMatchObject({ id: started.id, state: "done", claudeModels: [{ id: "claude-opus-5-5" }] });
    expect(await requestProbe()).toMatchObject({ state: "pending" });
  });

  it("실패를 기록하고, 직접 실행(대기 없음)이면 새 행을 만든다", async () => {
    const { failProbe, latestProbe, startProbe } = await import("@/pipeline/probe");
    await failProbe("중단됨");
    expect(await latestProbe()).toMatchObject({ state: "failed", error: "중단됨" });
    expect(await failProbe("또 실패")).toBeNull();

    const direct = await startProbe(null);
    expect(direct).toMatchObject({ state: "running" });
    await failProbe("요청 실패: 401 postgres://u:secret@h/db", direct.id);
    const latest = await latestProbe();
    expect(latest?.error).toContain("postgres://***");
    expect(latest?.error).not.toContain("secret");
  });

  it("Claude 모델 목록: 실패하면 오류를 목록 대신 남긴다", async () => {
    const { collectClaudeModels } = await import("@/pipeline/probe");
    expect(await collectClaudeModels(async () => [{ id: "claude-haiku-5-5", label: "Claude Haiku 5.5" }])).toEqual([
      { id: "claude-haiku-5-5", label: "Claude Haiku 5.5" },
    ]);
    expect(
      await collectClaudeModels(async () => {
        throw new Error("Anthropic 401");
      }),
    ).toEqual({ error: "Anthropic 401" });
  });

  it("자동 갱신: 목록이 없거나 하루 지났을 때만, 진행 중·방금 실패면 안 함", async () => {
    const { needsRefresh, CATALOG_MAX_AGE_MS } = await import("@/pipeline/probe");
    const now = Date.UTC(2026, 9, 12);
    const probe = (state: "pending" | "running" | "done" | "failed", ageMs: number) =>
      ({ state, updatedAt: new Date(now - ageMs) }) as Parameters<typeof needsRefresh>[0];

    expect(needsRefresh(null, null, now)).toBe(true);
    expect(needsRefresh(probe("done", 1000), probe("done", 1000), now)).toBe(false);
    expect(needsRefresh(probe("done", CATALOG_MAX_AGE_MS + 1), probe("done", CATALOG_MAX_AGE_MS + 1), now)).toBe(true);
    expect(needsRefresh(probe("running", 1000), null, now)).toBe(false);
    expect(needsRefresh(probe("failed", 1000), null, now)).toBe(false);
  });

  it("설정 저장: 빈 값은 미설정, 목록에 없는 목소리·음성 모델은 거절", async () => {
    const { getSettings, updateSettings } = await import("@/pipeline/settings");
    const base = {
      scriptModel: "",
      assistModel: " claude-haiku-5-5 ",
      videoModel: " gemini:gemini-omni-1.2-flash ",
      imageModel: "",
      voiceModel: "chirp3-hd",
      voice: "ko-KR-Chirp3-HD-Charon",
    };
    expect(await updateSettings(base)).toMatchObject({
      scriptModel: null,
      assistModel: "claude-haiku-5-5",
      videoModel: "gemini:gemini-omni-1.2-flash",
      imageModel: null,
      voiceModel: "chirp3-hd",
      voice: "ko-KR-Chirp3-HD-Charon",
    });
    await expect(updateSettings({ ...base, voiceModel: "eleven_v3" })).rejects.toThrow(RangeError);
    await expect(updateSettings({ ...base, voice: "5n5gqmaQi9Ewevrz7bOS" })).rejects.toThrow(RangeError);
    await expect(updateSettings({ ...base, voice: "x".repeat(201) })).rejects.toThrow(RangeError);
    expect((await getSettings()).voice).toBe("ko-KR-Chirp3-HD-Charon");
  });
});
