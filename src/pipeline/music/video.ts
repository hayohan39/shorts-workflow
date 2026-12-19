import {
  assDocument,
  assTime,
  escapeText,
  FONT_NAME,
  LINE_MAX,
  splitLines,
  SUBTITLE_SIZES,
  type SubtitleSize,
} from "@/pipeline/compose/ass";
import type { Timeline } from "@/pipeline/compose/timeline";
import type { LyricLine } from "@/pipeline/music/lyrics";
import type { MusicScene } from "@/pipeline/music/scenes";

// 하박 영상 합성 재료(DB 를 모르는 순수 규칙): 장면 이미지 타임라인과 노래방식 가사 자막.
// 시각은 모두 영상 기준(구간 시작 = 0초). 장면·가사 줄은 곡 처음 기준 시각이라 구간 시작을 뺀다.

/** 가사 줄이 끝난 뒤 다음 줄이 없을 때 화면에 더 남기는 시간(초). */
const LINE_HOLD = 1;
/** 너무 짧은 줄도 이만큼은 보인다(초). */
const MIN_LINE = 0.4;

const round = (seconds: number) => Math.round(seconds * 1000) / 1000;

/** 장면 이미지 타임라인. 구성의 장면 경계를 그대로 쓰고, 끝은 구간 끝에 맞춘다. */
export function musicTimeline(
  scenes: Pick<MusicScene, "no" | "start" | "end">[],
  segment: { start: number; seconds: number },
): Timeline {
  if (!scenes.length) throw new Error("장면이 없습니다.");
  const sorted = [...scenes].sort((a, b) => a.start - b.start);
  const planned = sorted.map((scene, index) => {
    const start = index === 0 ? 0 : Math.max(0, scene.start - segment.start);
    const end =
      index === sorted.length - 1 ? segment.seconds : Math.min(segment.seconds, sorted[index + 1].start - segment.start);
    const duration = round(Math.max(end - start, 0.1));
    return { no: scene.no, kind: "image" as const, narration: "", start: round(start), duration, speech: duration };
  });
  return { scenes: planned, total: round(segment.seconds) };
}

export interface LyricCue {
  start: number;
  end: number;
  /** 부르는 동안(start ~ singEnd) 글자가 차오른다. */
  singEnd: number;
  text: string;
}

/** 영상 구간에 걸친 가사 줄을 영상 시각으로. 다음 줄이 시작하면 앞 줄은 내려간다. */
export function lyricCues(
  lines: Pick<LyricLine, "text" | "start" | "end">[],
  segment: { start: number; seconds: number },
): LyricCue[] {
  const shifted = lines
    .map((line) => ({ text: line.text.trim(), start: line.start - segment.start, end: line.end - segment.start }))
    .filter((line) => line.text && line.end > 0 && line.start < segment.seconds)
    .sort((a, b) => a.start - b.start);
  return shifted.flatMap((line, index) => {
    const start = Math.max(0, line.start);
    const next = shifted[index + 1]?.start ?? Infinity;
    const end = Math.min(next, line.end + LINE_HOLD, segment.seconds);
    if (end - start < 0.05) return [];
    return [
      {
        start: round(start),
        end: round(Math.max(end, Math.min(start + MIN_LINE, segment.seconds))),
        singEnd: round(Math.min(Math.max(line.end, start + MIN_LINE), end)),
        text: line.text,
      },
    ];
  });
}

/** 한 줄을 노래방식(\kf)으로: 부르는 시간을 글자(공백 제외)마다 고르게 나눈다. 긴 줄은 두 줄로 나눠 보인다. */
export function karaokeText(text: string, seconds: number, lineMax = LINE_MAX): string {
  const rows = splitLines(text, lineMax);
  const letters = rows.reduce((sum, row) => sum + [...row].filter((ch) => ch.trim()).length, 0);
  const total = Math.max(1, Math.round(seconds * 100));
  let given = 0;
  let index = 0;
  return rows
    .map((row) =>
      [...row]
        .map((ch) => {
          if (!ch.trim()) return ch;
          index++;
          const until = Math.round((total * index) / Math.max(letters, 1));
          const cs = until - given;
          given = until;
          return `{\\kf${cs}}${escapeText(ch)}`;
        })
        .join(""),
    )
    .join("\\N");
}

/** 노래방식 가사 자막 + 채널 고지. 차오르기 전은 흰색, 부른 글자는 노란색. 가사는 같은 크기 단계의 본문 자막보다 4px 크다. */
export function buildLyricAss(cues: LyricCue[], total: number, notice = "", size: SubtitleSize = "large"): string {
  const { font, lineMax } = SUBTITLE_SIZES[size];
  const style = `Style: Lyric,${FONT_NAME},${font + 4},&H0000FFFF,&H00FFFFFF,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,6,0,2,80,80,520,1`;
  const events = cues.map(
    (cue) =>
      `Dialogue: 0,${assTime(cue.start)},${assTime(cue.end)},Lyric,,0,0,0,,${karaokeText(cue.text, cue.singEnd - cue.start, lineMax)}`,
  );
  return assDocument([style], events, notice, total);
}
