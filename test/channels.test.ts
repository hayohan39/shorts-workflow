import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createMigratedSchema, testDatabaseUrl } from "./helpers/db";
import { validSubmission } from "./helpers/script";

describe.skipIf(!testDatabaseUrl)("채널 (실제 DB)", () => {
  let drop: () => Promise<void>;

  beforeAll(async () => {
    const schema = await createMigratedSchema("channels");
    drop = schema.drop;
    process.env.DATABASE_URL = schema.url;
  });

  afterAll(async () => {
    const { getPool } = await import("@/lib/db");
    await getPool().end();
    await drop();
  });

  it("라쿤씨(생성형)·새새 열매(편집형)·음악 채널(음악형)·뚱이씨(생성형)가 있고, 기존 에피소드는 라쿤씨 것이다", async () => {
    const { listChannels, channelLabel } = await import("@/pipeline/channels");
    const { createEpisode } = await import("@/pipeline/episodes");
    const channels = await listChannels();
    expect(
      channels.map(({ slug, route, youtubeTokenSecret, youtubeChannelId }) => ({
        slug,
        route,
        youtubeTokenSecret,
        youtubeChannelId,
      })),
    ).toEqual([
      { slug: "raccoon", route: "ai", youtubeTokenSecret: "YOUTUBE_REFRESH_TOKEN_RACCOON", youtubeChannelId: null },
      { slug: "saesae", route: "clips", youtubeTokenSecret: "YOUTUBE_REFRESH_TOKEN_SAESAE", youtubeChannelId: null },
      { slug: "music", route: "music", youtubeTokenSecret: "YOUTUBE_REFRESH_TOKEN_MUSIC", youtubeChannelId: null },
      { slug: "ttungi", route: "ai", youtubeTokenSecret: "YOUTUBE_REFRESH_TOKEN_TTUNGI", youtubeChannelId: null },
    ]);
    expect(channels.map(channelLabel)).toEqual(["🦝 피부건강 라쿤씨", "🐦 새새 열매", "🎤 하박", "🤰 산모건강 뚱이씨"]);
    // 대본 쇼츠 채널은 길이 자동(null), 하박은 음원 길이를 써서 쓰지 않는 값 그대로
    expect(channels.map((channel) => channel.defaultSeconds)).toEqual([null, null, 30, null]);
    expect(await createEpisode({ topic: "기본 채널", outline: "" })).toMatchObject({ channel: "raccoon", targetSeconds: 30 });
    expect((await createEpisode({ topic: "30초", outline: "", targetSeconds: 30 })).targetSeconds).toBe(30);
    await expect(createEpisode({ topic: "1분", outline: "", targetSeconds: 60 })).rejects.toThrow("영상 길이는");
  });

  it("채널 설정: 이름·아이콘·기본 길이·유튜브 채널 ID 를 바꾸고(제작 방식은 그대로), 잘못된 값은 이유와 함께 거절한다", async () => {
    const { updateChannel, getChannel } = await import("@/pipeline/channels");
    const base = {
      name: "새새 열매",
      emoji: "🐦",
      defaultSeconds: 30,
      youtubeChannelId: "",
      descriptionFooter: "",
      videoNotice: "",
      subtitleFont: 72,
      narrationSpeed: 1,
      lengthRange: { min: 20, target: 30, max: 50 },
    };
    await expect(updateChannel("saesae", { ...base, name: "  " })).rejects.toThrow("채널 이름을 입력하세요");
    // 자막 44~88px(2px 단위), 배속 1.0~1.5(0.1 단위). 기본은 지금까지와 같은 72px·1배속
    expect(await getChannel("saesae")).toMatchObject({ subtitleFont: 72, narrationSpeed: 1 });
    for (const subtitleFont of [42, 90, 61, Number.NaN]) {
      await expect(updateChannel("saesae", { ...base, subtitleFont })).rejects.toThrow("자막 크기는 44~88px");
    }
    for (const narrationSpeed of [0.9, 1.6, 1.25, Number.NaN]) {
      await expect(updateChannel("saesae", { ...base, narrationSpeed })).rejects.toThrow("내레이션 배속은 1~1.5배");
    }
    expect(await updateChannel("saesae", { ...base, subtitleFont: 58, narrationSpeed: 1.3 })).toMatchObject({
      subtitleFont: 58,
      narrationSpeed: 1.3,
    });
    await expect(updateChannel("saesae", { ...base, youtubeChannelId: "my-channel" })).rejects.toThrow("UC 로 시작하는 24자");
    await expect(updateChannel("saesae", { ...base, defaultSeconds: 60 })).rejects.toThrow("기본 길이는 자동 또는 20~50초");
    // 길이 범위: 20~55초(5초 단위), 최소 ≤ 적정 ≤ 최대. 기본 길이는 그 범위 안
    expect((await getChannel("saesae"))?.lengthRange).toEqual({ min: 20, target: 30, max: 50 });
    for (const lengthRange of [
      { min: 15, target: 30, max: 50 },
      { min: 20, target: 30, max: 60 },
      { min: 30, target: 25, max: 50 },
      { min: 20, target: 32, max: 50 },
    ]) {
      await expect(updateChannel("saesae", { ...base, lengthRange })).rejects.toThrow("최소 ≤ 적정 ≤ 최대");
    }
    await expect(updateChannel("saesae", { ...base, lengthRange: { min: 35, target: 40, max: 55 } })).rejects.toThrow(
      "35~55초",
    );
    expect(
      await updateChannel("saesae", { ...base, defaultSeconds: null, lengthRange: { min: 25, target: 35, max: 55 } }),
    ).toMatchObject({ lengthRange: { min: 25, target: 35, max: 55 } });
    // 새 쇼츠의 길이도 채널 범위 안이어야 한다(범위를 줄이기 전에 연 화면에서 낸 값 등)
    const { createEpisode } = await import("@/pipeline/episodes");
    await expect(createEpisode({ topic: "짧게", outline: "", route: "clips", channel: "saesae", targetSeconds: 20 })).rejects.toThrow(
      "이 채널의 25~55초 안에서",
    );
    const made = await Promise.all(
      [55, null].map((targetSeconds) => createEpisode({ topic: "범위 안", outline: "", route: "clips", channel: "saesae", targetSeconds })),
    );
    expect(made.map((episode) => episode.targetSeconds)).toEqual([55, null]);
    // 다음 테스트(채널별 목록)에 섞이지 않게 지운다
    const { query } = await import("@/lib/db");
    await query("delete from episodes where id = any($1)", [made.map((episode) => episode.id)]);
    await expect(updateChannel("nope", base)).rejects.toThrow("채널을 찾을 수 없습니다");

    const id = "UC" + "a".repeat(22);
    expect(await updateChannel("saesae", { ...base, name: " 새새 열매 🍒 ", youtubeChannelId: ` ${id} ` })).toMatchObject({
      name: "새새 열매 🍒",
      route: "clips",
      youtubeChannelId: id,
    });
    // 비우면 연결을 끊는다(자동 업로드를 하지 않는다)
    await updateChannel("saesae", base);
    expect(await getChannel("saesae")).toMatchObject({
      name: "새새 열매",
      route: "clips",
      defaultSeconds: 30,
      youtubeChannelId: null,
    });
  });

  it("에피소드는 채널에 속하고, 목록과 최근 대본(훅 겹침 방지)은 채널별로 본다", async () => {
    const { createEpisode, listEpisodes } = await import("@/pipeline/episodes");
    const { saveScript, recentScripts } = await import("@/pipeline/scripts");
    const { toDraft } = await import("@/pipeline/script/schema");
    const bird = await createEpisode({ topic: "참새의 모래 목욕", outline: "", route: "clips", channel: "saesae" });
    const skin = await createEpisode({ topic: "세라마이드", outline: "", channel: "raccoon" });
    await expect(createEpisode({ topic: "x", outline: "", channel: "nope" })).rejects.toThrow();

    expect((await listEpisodes({ channel: "saesae" })).map((episode) => episode.id)).toEqual([bird.id]);
    expect((await listEpisodes({ channel: "raccoon" })).map((episode) => episode.id)).toContain(skin.id);
    expect((await listEpisodes()).map((episode) => episode.id)).toEqual(expect.arrayContaining([bird.id, skin.id]));

    const meta = { source: "generated" as const, warnings: [], model: null, usage: null };
    await saveScript(bird.id, toDraft(validSubmission()), meta);
    await saveScript(skin.id, toDraft(validSubmission()), meta);
    const next = await createEpisode({ topic: "까치의 장난", outline: "", route: "clips", channel: "saesae" });
    expect((await recentScripts(next)).map((script) => script.episodeId)).toEqual([bird.id]);
  });

  it("유튜브 채널 ID 가 없는 채널이면 영상을 받거나 올리기 전에 멈춘다", async () => {
    const { query } = await import("@/lib/db");
    const { createEpisode, getEpisode } = await import("@/pipeline/episodes");
    const { saveScript } = await import("@/pipeline/scripts");
    const { toDraft } = await import("@/pipeline/script/schema");
    const { saveAsset } = await import("@/pipeline/assets");
    const { runUploadStep } = await import("@/pipeline/steps/upload");
    const episode = await createEpisode({ topic: "올릴 채널 없음", outline: "", channel: "saesae" });
    await saveScript(episode.id, toDraft(validSubmission()), { source: "generated", warnings: [], model: null, usage: null });
    await saveAsset({
      episodeId: episode.id,
      kind: "final",
      model: null,
      credits: 0,
      url: "https://blob.test/final.mp4",
      meta: { scriptVersion: 1 },
    });
    await query("update episodes set status = 'ready', upload_privacy = 'public' where id = $1", [episode.id]);

    const fetchImpl = vi.fn<typeof fetch>();
    await expect(runUploadStep((await getEpisode(episode.id))!, { deps: { fetchImpl } })).rejects.toThrow(
      '"새새 열매" 채널 설정에 유튜브 채널 ID 가 없습니다',
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
