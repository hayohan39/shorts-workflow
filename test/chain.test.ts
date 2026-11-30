import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMigratedSchema, testDatabaseUrl } from "./helpers/db";

const BLOB = "https://abc123.public.blob.vercel-storage.com";

describe.skipIf(!testDatabaseUrl)("같은 실행에서 이어 갈 단계 (실제 DB)", () => {
  let drop: () => Promise<void>;

  beforeAll(async () => {
    const schema = await createMigratedSchema("chain");
    drop = schema.drop;
    process.env.DATABASE_URL = schema.url;
  });

  afterAll(async () => {
    const { getPool } = await import("@/lib/db");
    await getPool().end();
    await drop();
  });

  it("장면 생성 뒤 합성: 내레이션이 있을 때만(음악형은 늘)", async () => {
    const { createEpisode, getEpisode } = await import("@/pipeline/episodes");
    const { saveAsset } = await import("@/pipeline/assets");
    const { nextChainedStep } = await import("@/pipeline/chain");
    const ai = await createEpisode({ topic: "생성형", outline: "" });
    expect(await nextChainedStep("render", ai)).toBeNull();
    await saveAsset({
      episodeId: ai.id,
      kind: "voice",
      model: "chirp3-hd",
      credits: 0,
      url: "https://blob.test/n.mp3",
      meta: {},
    });
    expect(await nextChainedStep("render", (await getEpisode(ai.id))!)).toBe("compose");
    const music = await createEpisode({ topic: "새 음원", outline: "", route: "music", channel: "music" });
    expect(await nextChainedStep("render", music)).toBe("compose");
    expect(await nextChainedStep("compose", music)).toBeNull();
  });

  it("하박 자동 만들기: 맞추기가 끝나면 가사 확정 → 이미지, 표시는 한 번만 쓰고 끈다", async () => {
    const { createEpisode, getEpisode } = await import("@/pipeline/episodes");
    const { saveMusicTrack, saveLyrics, saveLyricLines, setAutoMake, getMusicTrack } = await import("@/pipeline/music/track");
    const { nextChainedStep } = await import("@/pipeline/chain");
    const episode = await createEpisode({ topic: "새 음원", outline: "", route: "music", channel: "music" });
    await saveMusicTrack(episode.id, {
      audioUrl: `${BLOB}/music/${episode.id}/song.mp3`,
      fileName: "song.mp3",
      durationSeconds: 20,
    });
    await saveLyrics(episode.id, "첫 줄\n둘째 줄");
    await saveLyricLines(episode.id, [
      { text: "첫 줄", start: 1, end: 3, source: "matched" },
      { text: "둘째 줄", start: 4, end: 6, source: "matched" },
    ]);

    const { takeAutoMake } = await import("@/pipeline/chain");
    // 그냥 "자동 맞추기" 는 맞추기에서 멈춘다
    expect(await takeAutoMake("align", episode.id)).toBe(false);
    expect(await nextChainedStep("align", (await getEpisode(episode.id))!)).toBeNull();
    expect((await getEpisode(episode.id))!.status).toBe("queued");

    // 자동 만들기: 실행이 시작할 때 표시를 읽고 바로 끈다 → 맞추기가 끝나면 가사 확정 → 이미지
    await setAutoMake(episode.id, true);
    expect(await takeAutoMake("render", episode.id)).toBe(false);
    const auto = await takeAutoMake("align", episode.id);
    expect(auto).toBe(true);
    expect((await getMusicTrack(episode.id))!.autoMake).toBe(false);
    expect(await nextChainedStep("align", (await getEpisode(episode.id))!, { auto })).toBe("render");
    expect((await getEpisode(episode.id))!.status).toBe("approved");

    // 맞추기가 실패해 "다시 시도" 하는 실행은 표시가 이미 꺼져 있어 이어 가지 않는다(크레딧이 몰래 나가지 않게)
    expect(await takeAutoMake("align", episode.id)).toBe(false);
  });
});
