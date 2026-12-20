import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { canEditCompose, composedWith, composeSettings } from "@/pipeline/episodes";
import { createMigratedSchema, testDatabaseUrl } from "./helpers/db";

describe("쇼츠별 배속·자막 크기", () => {
  const channel = { narrationSpeed: 1.2, subtitleFont: 64 };

  it("이 편에서 고른 값이 없으면 채널 기본값, 채널도 없으면 1.0배·72px", () => {
    expect(composeSettings({ narrationSpeed: null, subtitleFont: null }, channel)).toEqual(channel);
    expect(composeSettings({ narrationSpeed: 1.4, subtitleFont: null }, channel)).toEqual({ narrationSpeed: 1.4, subtitleFont: 64 });
    expect(composeSettings({ narrationSpeed: null, subtitleFont: 50 }, null)).toEqual({ narrationSpeed: 1, subtitleFont: 50 });
  });

  it("완성 영상에 남긴 값만 읽는다(예전 영상은 기록이 없다)", () => {
    expect(composedWith({ narrationSpeed: 1.3, subtitleFont: 60, seconds: 30 })).toEqual({ narrationSpeed: 1.3, subtitleFont: 60 });
    expect(composedWith({ seconds: 30 })).toEqual({});
  });

  it("영상을 승인하기 전, 진행 중인 단계가 없을 때만 바꿀 수 있다", () => {
    expect(canEditCompose({ status: "video_review", step: "compose", stepState: "done" })).toBe(true);
    expect(canEditCompose({ status: "script_review", step: null, stepState: null })).toBe(true);
    expect(canEditCompose({ status: "failed", step: "compose", stepState: "failed" })).toBe(true);
    expect(canEditCompose({ status: "video_review", step: "compose", stepState: "running" })).toBe(false);
    expect(canEditCompose({ status: "ready", step: "compose", stepState: "done" })).toBe(false);
    expect(canEditCompose({ status: "uploaded", step: "upload", stepState: "done" })).toBe(false);
    // 업로드 실패는 영상을 승인한 뒤다
    expect(canEditCompose({ status: "failed", step: "upload", stepState: "failed" })).toBe(false);
  });
});

describe.skipIf(!testDatabaseUrl)("쇼츠별 배속·자막 크기 저장 (실제 DB)", () => {
  let drop: () => Promise<void>;

  beforeAll(async () => {
    const schema = await createMigratedSchema("compose_settings");
    drop = schema.drop;
    process.env.DATABASE_URL = schema.url;
  });

  afterAll(async () => {
    const { getPool } = await import("@/lib/db");
    await getPool().end();
    await drop();
  });

  it("처음에는 비어 있어 채널 기본값을 쓰고, 저장하면 이 편의 값이 된다", async () => {
    const { createEpisode, getEpisode, setComposeSettings } = await import("@/pipeline/episodes");
    const episode = await createEpisode({ topic: "배속", outline: "" });
    expect(episode).toMatchObject({ narrationSpeed: null, subtitleFont: null });
    await setComposeSettings(episode.id, { narrationSpeed: 1.3, subtitleFont: 58 });
    expect(await getEpisode(episode.id)).toMatchObject({ narrationSpeed: 1.3, subtitleFont: 58 });
  });

  it("범위를 벗어난 값은 이유와 함께 거절한다", async () => {
    const { createEpisode, setComposeSettings } = await import("@/pipeline/episodes");
    const episode = await createEpisode({ topic: "잘못된 값", outline: "" });
    for (const narrationSpeed of [0.9, 1.6, 1.25, Number.NaN]) {
      await expect(setComposeSettings(episode.id, { narrationSpeed, subtitleFont: 72 })).rejects.toThrow("배속은 1~1.5배");
    }
    for (const subtitleFont of [42, 90, 61, Number.NaN]) {
      await expect(setComposeSettings(episode.id, { narrationSpeed: 1, subtitleFont })).rejects.toThrow("자막 크기는 44~88px");
    }
  });

  it("진행 중이거나 영상을 승인한 뒤에는 저장하지 않는다", async () => {
    const { query } = await import("@/lib/db");
    const { createEpisode, getEpisode, setComposeSettings } = await import("@/pipeline/episodes");
    const episode = await createEpisode({ topic: "잠금", outline: "" });
    await query("update episodes set status = 'video_review', step = 'compose', step_state = 'running' where id = $1", [episode.id]);
    await expect(setComposeSettings(episode.id, { narrationSpeed: 1.2, subtitleFont: 72 })).rejects.toThrow("진행 중인 단계가 없을 때");
    await query("update episodes set status = 'ready', step_state = 'done' where id = $1", [episode.id]);
    await expect(setComposeSettings(episode.id, { narrationSpeed: 1.2, subtitleFont: 72 })).rejects.toThrow("영상을 승인하기 전까지만");
    await query("update episodes set status = 'failed', step = 'upload', step_state = 'failed' where id = $1", [episode.id]);
    await expect(setComposeSettings(episode.id, { narrationSpeed: 1.2, subtitleFont: 72 })).rejects.toThrow("영상을 승인하기 전까지만");
    expect(await getEpisode(episode.id)).toMatchObject({ narrationSpeed: null, subtitleFont: null });
  });

  it("음악형은 배속을 쓰지 않아 자막 크기만 바꾼다", async () => {
    const { createEpisode, getEpisode, setComposeSettings } = await import("@/pipeline/episodes");
    const episode = await createEpisode({ topic: "노래", outline: "", route: "music", channel: "music" });
    await setComposeSettings(episode.id, { narrationSpeed: 1.5, subtitleFont: 60 });
    expect(await getEpisode(episode.id)).toMatchObject({ narrationSpeed: null, subtitleFont: 60 });
  });
});
