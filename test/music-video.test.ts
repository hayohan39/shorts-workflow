import { execFile, execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildFfmpegArgs } from "@/pipeline/compose/ffmpeg";
import type { LyricLine } from "@/pipeline/music/lyrics";
import { canEditImages } from "@/pipeline/music/rules";
import { buildLyricAss, karaokeText, lyricCues, musicTimeline } from "@/pipeline/music/video";
import { createMigratedSchema, testDatabaseUrl } from "./helpers/db";

const BLOB = "https://abc123.public.blob.vercel-storage.com";
const segment = { start: 10, seconds: 20 };
const lines: LyricLine[] = [
  { text: "첫 줄은 구간 전에 끝나", start: 6, end: 9.5, source: "matched" },
  { text: "걸쳐 있는 줄", start: 9, end: 11, source: "matched" },
  { text: "떡볶이 한 접시 주세요", start: 12, end: 14.5, source: "matched" },
  { text: "매콤달콤 오늘도 분식집", start: 18, end: 21, source: "guessed" },
  { text: "끝에 걸친 줄", start: 29, end: 32, source: "matched" },
  { text: "구간 뒤 줄", start: 31, end: 33, source: "matched" },
];

describe("하박 영상 타임라인", () => {
  it("구성의 장면 경계를 영상 시각으로 바꾸고, 끝은 구간 끝에 맞춘다", () => {
    const scenes = [
      { no: 2, start: 22.6, end: 30 },
      { no: 1, start: 10, end: 22.6 },
    ];
    expect(musicTimeline(scenes, segment)).toEqual({
      scenes: [
        { no: 1, kind: "image", narration: "", start: 0, duration: 12.6, speech: 12.6 },
        { no: 2, kind: "image", narration: "", start: 12.6, duration: 7.4, speech: 7.4 },
      ],
      total: 20,
    });
  });

  it("가사 줄: 구간 밖은 빼고, 걸친 줄은 잘라서, 다음 줄이 시작하면 앞 줄은 내려간다", () => {
    expect(lyricCues(lines, segment)).toEqual([
      { start: 0, end: 2, singEnd: 1, text: "걸쳐 있는 줄" },
      { start: 2, end: 5.5, singEnd: 4.5, text: "떡볶이 한 접시 주세요" },
      { start: 8, end: 12, singEnd: 11, text: "매콤달콤 오늘도 분식집" },
      { start: 19, end: 20, singEnd: 20, text: "끝에 걸친 줄" },
    ]);
  });

  it("노래방 자막: 부르는 시간을 글자마다 나눠 합이 맞고, 긴 줄은 두 줄로", () => {
    const text = karaokeText("떡볶이 한 접시", 2.5);
    const parts = [...text.matchAll(/\\kf(\d+)/g)].map((m) => Number(m[1]));
    expect(parts).toHaveLength(6);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(250);
    expect(text.startsWith("{\\kf42}떡")).toBe(true);
    expect(karaokeText("가나다라마바사아자차 카타파하가나다라마바", 2)).toContain("\\N");
    // ASS 제어 문자는 글자로
    expect(karaokeText("{a}", 1)).not.toContain("{a}");
  });

  it("ASS: 가사 스타일(부른 글자 노란색)·줄마다 이벤트·고지", () => {
    const ass = buildLyricAss(lyricCues(lines, segment), 20, "AI 이미지 사용");
    expect(ass).toContain("Style: Lyric,Noto Sans CJK KR,76,&H0000FFFF,&H00FFFFFF");
    expect(ass.match(/^Dialogue: 0,/gm)).toHaveLength(4);
    expect(ass).toContain("Dialogue: 1,0:00:00.00,0:00:20.00,Notice,,0,0,0,,AI 이미지 사용");
    expect(ass).toContain("Dialogue: 0,0:00:02.00,0:00:05.50,Lyric");
    // 채널 자막 크기 "작게": 가사도 4px 큰 60px
    expect(buildLyricAss(lyricCues(lines, segment), 20, "", "small")).toContain("Style: Lyric,Noto Sans CJK KR,60,");
  });

  it("ffmpeg: 음원은 구간 시작부터, 앞뒤 페이드", () => {
    const timeline = musicTimeline([{ no: 1, start: 10, end: 30 }], segment);
    const args = buildFfmpegArgs(timeline, {
      scenes: new Map([[1, "a.png"]]),
      narration: "song.mp3",
      output: "o.mp4",
      audioStart: 10,
    });
    expect(args.join(" ")).toContain("-ss 10.000 -i song.mp3");
    expect(args.join(" ")).toContain("afade=t=in:d=0.2,afade=t=out:st=18.500:d=1.5,loudnorm");
    // 내레이션 합성은 그대로(구간·페이드 없음)
    const plain = buildFfmpegArgs(timeline, { scenes: new Map([[1, "a.png"]]), narration: "n.mp3", output: "o.mp4" }).join(" ");
    expect(plain).not.toContain("-ss");
    expect(plain).not.toContain("afade");
  });

  it("영상 검토 중이나 합성이 실패했을 때도 이미지를 고칠 수 있다(고친 뒤 다시 합성)", () => {
    const base = { route: "music" as const, step: null, stepState: null };
    expect(canEditImages({ ...base, status: "video_review" })).toBe(true);
    expect(canEditImages({ ...base, status: "failed", step: "compose", stepState: "failed" })).toBe(true);
    expect(canEditImages({ ...base, status: "ready" })).toBe(false);
  });
});

const hasFfmpeg = (() => {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!testDatabaseUrl || !hasFfmpeg)("하박 영상 합성 (실제 DB·실제 ffmpeg)", () => {
  const run = promisify(execFile);
  let drop: () => Promise<void>;
  let media: string;

  beforeAll(async () => {
    const schema = await createMigratedSchema("musicvideo");
    drop = schema.drop;
    process.env.DATABASE_URL = schema.url;
    media = await mkdtemp(path.join(os.tmpdir(), "music-video-test-"));
    const ff = (...args: string[]) => run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { cwd: media });
    await ff("-f", "lavfi", "-i", "sine=f=330:d=40", "-c:a", "libmp3lame", "song.mp3");
    await ff("-f", "lavfi", "-i", "testsrc2=size=480x854", "-frames:v", "1", "scene-1.jpg");
    await ff("-f", "lavfi", "-i", "testsrc=size=600x600", "-frames:v", "1", "scene-2-mine-abc.png");
  }, 60_000);

  afterAll(async () => {
    const { getPool } = await import("@/lib/db");
    await getPool().end();
    await drop();
    await rm(media, { recursive: true, force: true });
  });

  it("음원 전체 + 이미지 2장(jpg·직접 올린 png) + 가사 → 33초 1080×1920 영상", async () => {
    const { query } = await import("@/lib/db");
    const { createEpisode, getEpisode } = await import("@/pipeline/episodes");
    const { saveMusicTrack, saveLyrics, saveLyricLines, confirmLyrics, saveImagePlan } = await import("@/pipeline/music/track");
    const { listAssets, saveAsset } = await import("@/pipeline/assets");
    const { runMusicComposeStep } = await import("@/pipeline/steps/music-compose");

    const episode = await createEpisode({ topic: "떡볶이 랩", outline: "", route: "music", channel: "music", targetSeconds: 20 });
    await saveMusicTrack(episode.id, {
      audioUrl: `${BLOB}/music/${episode.id}/song.mp3`,
      fileName: "song.mp3",
      durationSeconds: 33,
    });
    await saveLyrics(episode.id, lines.map((line) => line.text).join("\n"));
    await saveLyricLines(episode.id, lines);
    await confirmLyrics(episode.id);

    const fetchImpl = (async (url: string) =>
      new Response(await readFile(path.join(media, path.basename(url))))) as unknown as typeof fetch;
    const uploads: { pathname: string; bytes: number }[] = [];
    const deps = {
      fetchImpl,
      put: async (pathname: string, body: Buffer) => {
        uploads.push({ pathname, bytes: body.length });
        return { url: `${BLOB}/${pathname}` };
      },
    };

    await expect(runMusicComposeStep((await getEpisode(episode.id))!, { deps })).rejects.toThrow("이미지 구성이 없습니다");
    await saveImagePlan(episode.id, {
      version: 1,
      style: "s",
      scenes: [
        { no: 1, start: 0, end: 12.6, prompt: "a" },
        { no: 2, start: 12.6, end: 33, prompt: "b" },
      ],
      costUsd: 0,
    });
    await saveAsset({
      episodeId: episode.id,
      kind: "image",
      sceneNo: 1,
      model: "m",
      credits: 23,
      url: `${BLOB}/music/${episode.id}/scene-1.jpg`,
      meta: { planVersion: 1 },
    });
    await expect(runMusicComposeStep((await getEpisode(episode.id))!, { deps })).rejects.toThrow("장면 2번 이미지가 없습니다");
    await saveAsset({
      episodeId: episode.id,
      kind: "image",
      sceneNo: 2,
      model: null,
      credits: 0,
      url: `${BLOB}/music/${episode.id}/scene-2-mine-abc.png`,
      meta: { planVersion: 1, uploaded: true },
    });
    await query("update episodes set status = 'rendering' where id = $1", [episode.id]);

    const result = await runMusicComposeStep((await getEpisode(episode.id))!, { deps });
    expect(result.seconds).toBeCloseTo(33, 0);
    expect(uploads).toEqual([{ pathname: `music/${episode.id}/final.mp4`, bytes: expect.any(Number) }]);
    const [final] = await listAssets(episode.id, "final");
    expect(final).toMatchObject({ credits: 0, url: `${BLOB}/music/${episode.id}/final.mp4` });
    expect(final.meta).toMatchObject({ planVersion: 1, segmentStart: 0, lyricLines: 6 });
  }, 180_000);
});
