import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  alignLyrics,
  checkLyricLines,
  matchChars,
  moveLineStart,
  parseLyrics,
  type LyricLine,
  type Transcript,
} from "@/pipeline/music/lyrics";
import { canEditMusic } from "@/pipeline/music/rules";
import { createMigratedSchema, testDatabaseUrl } from "./helpers/db";

const fixtures = path.join(process.cwd(), "test", "fixtures");
// 실제 받아쓰기 결과: 한국어 문장 6줄을 3.0·7.5·13.0·17.0·22.5·27.0초에 놓고 반주를 섞은 시험 곡에
// scripts/align/transcribe.py(Demucs + faster-whisper large-v3-turbo)를 돌린 것.
const transcript = JSON.parse(readFileSync(path.join(fixtures, "align-transcript.json"), "utf8")) as Transcript;
const lyricsText = readFileSync(path.join(fixtures, "align-lyrics.txt"), "utf8");
const TRUTH = [3.0, 7.5, 13.0, 17.0, 22.5, 27.0];

describe("가사 맞추기", () => {
  it("붙여 넣은 가사에서 부르는 줄만 남긴다([Chorus] 표시·빈 줄 제외)", () => {
    expect(parseLyrics(lyricsText)).toEqual([
      "떡볶이 한 접시에 하루가 녹아",
      "매콤한 국물 위로 김이 올라",
      "친구야 오늘은 내가 쏠게",
      "어묵 하나 더 주세요 사장님",
      "떡볶이 떡볶이 빨간 떡볶이",
      "입안 가득 퍼지는 행복의 맛",
    ]);
    expect(parseLyrics("[Intro]\n\n  (oh)  \n[Verse 1] 첫  줄  \n")).toEqual(["(oh)", "첫 줄"]);
    expect(parseLyrics("[Chorus]\n\n")).toEqual([]);
  });

  it("같은 글자만 짝지은다(편집 거리 최소 경로)", () => {
    expect(matchChars([..."가나다라"], [..."가X다라"])).toEqual([0, -1, 2, 3]);
    expect(matchChars([..."가나다"], [..."가다"])).toEqual([0, -1, 1]);
    expect(matchChars([], [..."가"])).toEqual([]);
  });

  it("실제 받아쓰기로 줄 시작을 0.1초 안으로 찾는다(받아쓰기의 이른 단어 시작은 보컬 시작 시각으로 맞춤)", () => {
    const lines = alignLyrics(parseLyrics(lyricsText), transcript);
    expect(lines.map((line) => line.source)).toEqual(Array(6).fill("matched"));
    lines.forEach((line, i) => expect(Math.abs(line.start - TRUTH[i])).toBeLessThan(0.1));
    // 보컬 시작 시각에 맞추지 않으면 1초 가까이 이른 줄이 있다(받아쓰기 원래 시각).
    const raw = alignLyrics(parseLyrics(lyricsText), { ...transcript, onsets: [] });
    expect(Math.max(...raw.map((line, i) => Math.abs(line.start - TRUTH[i])))).toBeGreaterThan(0.5);
    // 줄은 겹치지 않는다
    lines.slice(1).forEach((line, i) => expect(line.start).toBeGreaterThanOrEqual(lines[i].end));
  });

  it("소리에서 못 찾은 줄은 앞뒤 줄 사이에 글자 수 비율로 넣는다", () => {
    const words = [
      { text: "하나", start: 1, end: 2 },
      { text: "둘둘", start: 2, end: 3 },
      { text: "다섯", start: 10, end: 11 },
    ];
    const lines = alignLyrics(["하나 둘둘", "셋셋셋셋", "넷넷", "다섯"], { words, onsets: [], duration: 20 });
    expect(lines.map((l) => [l.start, l.end, l.source])).toEqual([
      [1, 3, "matched"],
      [3, 7.67, "guessed"], // 3~10초를 글자 수 4:2 로
      [7.67, 10, "guessed"],
      [10, 11, "matched"],
    ]);
    // 하나도 못 찾으면 곡 전체에 나눠 넣는다
    expect(alignLyrics(["가가", "나나"], { words: [], onsets: [], duration: 8 }).map((l) => [l.start, l.end])).toEqual([
      [0, 4],
      [4, 8],
    ]);
  });

  it("화면에서 고친 시각은 줄·순서·범위를 검사한다", () => {
    const texts = ["첫 줄", "둘째 줄"];
    const ok: LyricLine[] = [
      { text: "첫 줄", start: 1, end: 2, source: "manual" },
      { text: "둘째 줄", start: 2.5, end: 4, source: "matched" },
    ];
    expect(checkLyricLines(ok, texts, 10)).toEqual(ok);
    expect(() => checkLyricLines(ok.slice(0, 1), texts, 10)).toThrow("줄 수가 맞지 않습니다");
    expect(() => checkLyricLines([ok[0], { ...ok[1], text: "다른 줄" }], texts, 10)).toThrow("가사가 바뀌었습니다");
    expect(() => checkLyricLines([ok[0], { ...ok[1], start: 0.5 }], texts, 10)).toThrow("2번 줄이 앞 줄보다 먼저");
    expect(() => checkLyricLines([ok[0], { ...ok[1], end: 2 }], texts, 10)).toThrow("2번 줄의 시각");
    expect(() => checkLyricLines([ok[0], { ...ok[1], end: 99 }], texts, 10)).toThrow("2번 줄의 시각");
    expect(() => checkLyricLines("x", texts, 10)).toThrow("줄 수가 맞지 않습니다");
  });

  it("줄 시작을 옮기면 끝도 같이 옮기고, 앞뒤 줄과 겹치지 않게 맞춘다", () => {
    const lines: LyricLine[] = [
      { text: "a", start: 1, end: 3, source: "matched" },
      { text: "b", start: 3, end: 5, source: "matched" },
      { text: "c", start: 6, end: 8, source: "guessed" },
    ];
    const moved = moveLineStart(lines, 1, 2.5);
    expect(moved[1]).toEqual({ text: "b", start: 2.5, end: 4.5, source: "manual" });
    expect(moved[0].end).toBe(2.5); // 앞 줄은 새 시작에서 끝난다
    expect(moved[2]).toBe(lines[2]);
    // 앞 줄 시작·다음 줄 시작을 넘어가지 않는다
    expect(moveLineStart(lines, 1, 0).at(1)?.start).toBe(1.1);
    expect(moveLineStart(lines, 1, 9).at(1)).toMatchObject({ start: 5.9, end: 6 });
    expect(moveLineStart(lines, 0, -5)[0].start).toBe(0);
  });

  it("가사 맞추기가 실패해도 음원·가사를 고칠 수 있다", () => {
    const base = { route: "music" as const, status: "failed" as const, step: "align" as const, stepState: "failed" as const };
    expect(canEditMusic(base)).toBe(true);
    expect(canEditMusic({ ...base, step: "render" })).toBe(false);
  });
});

describe.skipIf(!testDatabaseUrl)("가사 맞추기 (실제 DB, 가짜 받아쓰기)", () => {
  let drop: () => Promise<void>;
  const BLOB = "https://x.public.blob.vercel-storage.com";

  beforeAll(async () => {
    const schema = await createMigratedSchema("lyrics");
    drop = schema.drop;
    process.env.DATABASE_URL = schema.url;
  });

  afterAll(async () => {
    const { getPool } = await import("@/lib/db");
    await getPool().end();
    await drop();
  });

  async function musicEpisode() {
    const { createEpisode, getEpisode } = await import("@/pipeline/episodes");
    const { saveMusicTrack } = await import("@/pipeline/music/track");
    const episode = await createEpisode({ topic: "떡볶이 랩", outline: "", route: "music", channel: "music", targetSeconds: 30 });
    await saveMusicTrack(episode.id, {
      audioUrl: `${BLOB}/music/${episode.id}/song.mp3`,
      fileName: "song.mp3",
      durationSeconds: 33,
    });
    return (await getEpisode(episode.id))!;
  }

  it("가사가 없으면 맞추기를 시작하지 않고, 가사를 바꾸면 줄 시각을 비운다", async () => {
    const { triggerStep } = await import("@/pipeline/trigger");
    const { saveLyrics, saveLyricLines, getMusicTrack, saveMusicTrack } = await import("@/pipeline/music/track");
    const { createEpisode } = await import("@/pipeline/episodes");
    const episode = await musicEpisode();
    const dispatch = vi.fn(async () => {});
    await expect(triggerStep(episode.id, "align", dispatch)).rejects.toThrow("가사를 먼저");
    const ai = await createEpisode({ topic: "보습", outline: "" });
    await expect(triggerStep(ai.id, "align", dispatch)).rejects.toThrow("음원을 먼저");
    await expect(saveLyrics(episode.id, "[Chorus]")).rejects.toThrow("부르는 가사 줄이 없습니다");

    await saveLyrics(episode.id, lyricsText);
    await triggerStep(episode.id, "align", dispatch);
    expect(dispatch).toHaveBeenCalledWith("align", episode.id);

    const { query } = await import("@/lib/db");
    await query("update episodes set step_state = 'done' where id = $1", [episode.id]);
    await saveLyricLines(episode.id, alignLyrics(parseLyrics(lyricsText), transcript));
    expect((await getMusicTrack(episode.id))?.lyricLines).toHaveLength(6);
    // 같은 가사로 다시 저장하면 그대로, 바꾸면 비운다
    await saveLyrics(episode.id, lyricsText);
    expect((await getMusicTrack(episode.id))?.lyricLines).toHaveLength(6);
    await saveLyrics(episode.id, `${lyricsText}\n새 줄`);
    expect((await getMusicTrack(episode.id))?.lyricLines).toBeNull();
    // 음원을 바꿔도 비운다
    await saveLyrics(episode.id, lyricsText);
    await saveLyricLines(episode.id, alignLyrics(parseLyrics(lyricsText), transcript));
    await saveMusicTrack(episode.id, { audioUrl: `${BLOB}/music/${episode.id}/v2.mp3`, fileName: "v2.mp3", durationSeconds: 40 });
    const track = await getMusicTrack(episode.id);
    expect(track).toMatchObject({ lyricLines: null, lyrics: lyricsText.trim() });
  });

  it("맞추기 단계: 음원을 받아 받아쓰기를 돌리고 줄 시각을 저장한다", async () => {
    const { runAlignStep } = await import("@/pipeline/steps/align");
    const { saveLyrics, getMusicTrack } = await import("@/pipeline/music/track");
    const { writeFile, readFile } = await import("node:fs/promises");
    const episode = await musicEpisode();
    await saveLyrics(episode.id, lyricsText);
    const seen: { audio: string; lyrics: string }[] = [];
    const notes: string[] = [];
    const asked: string[] = [];
    const send = (async (params: { messages: { content: unknown }[] }) => {
      asked.push(String(params.messages[0].content));
      return {
        model: "claude-haiku-5-5",
        stop_reason: "tool_use",
        usage: { input_tokens: 500, output_tokens: 100 },
        content: [
          {
            type: "tool_use",
            id: "t1",
            name: "submit_song",
            input: { title: "떡볶이는 못 참지 🌶️", concept: "분식집 앞 밤거리, 매콤한 랩." },
          },
        ],
      };
    }) as never;
    const result = await runAlignStep(episode, {
      progress: async (note) => void notes.push(note),
      deps: {
        fetchImpl: (async () => new Response(new Uint8Array([1, 2, 3]))) as unknown as typeof fetch,
        transcribe: async (files) => {
          seen.push({ audio: (await readFile(files.audio)).toString("hex"), lyrics: await readFile(files.lyrics, "utf8") });
          await writeFile(files.out, JSON.stringify(transcript));
        },
        send,
      },
    });
    expect(result).toEqual({ matched: 6, total: 6 });
    expect(seen).toEqual([{ audio: "010203", lyrics: lyricsText.trim() }]);
    expect(notes.at(-1)).toBe('가사 6줄 중 6줄을 소리에서 찾음 · 제목 "떡볶이는 못 참지 🌶️"');
    // 제목·컨셉은 가사를 보고 Claude 가 짓는다
    expect(asked[0]).toContain(lyricsText.trim().split("\n")[0]);
    const { getEpisode } = await import("@/pipeline/episodes");
    expect(await getEpisode(episode.id)).toMatchObject({ topic: "떡볶이는 못 참지 🌶️", outline: "분식집 앞 밤거리, 매콤한 랩." });
    const lines = (await getMusicTrack(episode.id))?.lyricLines ?? [];
    lines.forEach((line, i) => expect(Math.abs(line.start - TRUTH[i])).toBeLessThan(0.1));

    // 제목 짓기가 실패해도 가사 맞추기는 성공(제목은 그대로)
    const failing = (async () => {
      throw new Error("overloaded");
    }) as never;
    const again = await runAlignStep(episode, {
      deps: {
        fetchImpl: (async () => new Response(new Uint8Array([1]))) as unknown as typeof fetch,
        transcribe: async (files) => writeFile(files.out, JSON.stringify(transcript)),
        send: failing,
      },
    });
    expect(again.matched).toBe(6);
    expect((await getEpisode(episode.id))?.topic).toBe("떡볶이는 못 참지 🌶️");

    // 받아쓰기가 아무것도 못 들으면 실패
    await expect(
      runAlignStep(episode, {
        deps: {
          fetchImpl: (async () => new Response(new Uint8Array([1]))) as unknown as typeof fetch,
          transcribe: async (files) => writeFile(files.out, JSON.stringify({ words: [], onsets: [], duration: 3 })),
        },
      }),
    ).rejects.toThrow("알아듣지 못했습니다");
  });

  it("화면에서 고친 시각은 대기 중일 때만, 검사해서 저장한다", async () => {
    const { saveLyrics, saveLyricLines, getMusicTrack } = await import("@/pipeline/music/track");
    const { query } = await import("@/lib/db");
    const episode = await musicEpisode();
    await saveLyrics(episode.id, lyricsText);
    const aligned = alignLyrics(parseLyrics(lyricsText), transcript);
    const edited = moveLineStart(aligned, 2, 13.3);
    await saveLyricLines(episode.id, edited, { manual: true });
    expect((await getMusicTrack(episode.id))?.lyricLines?.[2]).toMatchObject({ start: 13.3, source: "manual" });
    await expect(saveLyricLines(episode.id, edited.slice(1), { manual: true })).rejects.toThrow("줄 수가 맞지 않습니다");
    await query("update episodes set step = 'align', step_state = 'running' where id = $1", [episode.id]);
    await expect(saveLyricLines(episode.id, edited, { manual: true })).rejects.toThrow("지금은 음원을 바꿀 수 없습니다");
  });
});
