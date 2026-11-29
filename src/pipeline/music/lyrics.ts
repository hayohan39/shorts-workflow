// 하박 가사 맞추기(DB 를 모르는 순수 규칙). 소리 쪽(보컬 분리·받아쓰기·보컬 시작 시각)은 scripts/align/transcribe.py 가 하고,
// 여기서는 붙여 넣은 가사의 줄마다 몇 초에 시작·끝나는지 정한다.
//   1. 가사와 받아쓰기 글자를 편집 거리로 맞춘다(공백·문장부호는 빼고, 같은 글자만 시각의 근거로 쓴다).
//   2. 줄의 시작은 받아쓰기의 단어 시작이 앞의 쉼을 삼켜 일찍 잡히는 일이 많아, 그 줄 둘째 단어 전의 마지막 보컬 시작 시각에 맞춘다.
//   3. 맞는 글자가 거의 없는 줄은 앞뒤 줄 사이에 글자 수 비율로 넣는다("guessed", 화면에서 직접 조정).

export const LYRICS_MAX = 5000;
/** 한 줄에서 이만큼(비율) 이상 글자가 맞아야 받아쓰기 시각을 믿는다. */
const MIN_MATCH_RATIO = 0.3;
/** 줄 시작을 보컬 시작 시각에 맞출 때, 받아쓰기 시작보다 이만큼 앞까지는 본다. */
const SNAP_BEFORE = 0.3;
/** 둘째 단어가 없을 때 첫 단어 시작부터 이만큼 뒤까지 본다. */
const SNAP_AFTER = 2;
/** 한 줄의 최소 길이(초). */
const MIN_LINE_SECONDS = 0.3;

export interface LyricLine {
  text: string;
  /** 곡 처음 기준 초 */
  start: number;
  end: number;
  /** matched: 받아쓰기로 찾음 · guessed: 앞뒤 줄로 짐작 · manual: 직접 조정 */
  source: "matched" | "guessed" | "manual";
}

export interface TranscriptWord {
  text: string;
  start: number;
  end: number;
}

export interface Transcript {
  words: TranscriptWord[];
  /** 보컬이 쉬었다가 다시 나오는 시각들(초, 오름차순). */
  onsets: number[];
  duration: number;
}

/** 붙여 넣은 가사에서 부르는 줄만 남긴다: [Chorus] 같은 표시와 빈 줄은 빼고 공백을 정리한다. */
export function parseLyrics(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/\[[^\]]*\]/g, "")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter((line) => /[\p{L}\p{N}]/u.test(line));
}

const chars = (text: string) => [...text.normalize("NFC").toLowerCase()].filter((ch) => /[\p{L}\p{N}]/u.test(ch));
const round = (seconds: number) => Math.round(seconds * 100) / 100;

/** 받아쓰기 글자 하나: 그 글자가 든 단어 번호와, 단어 안에서 글자 위치로 나눈 대략의 시각. */
interface HeardChar {
  ch: string;
  word: number;
  time: number;
}

function heardChars(words: TranscriptWord[]): HeardChar[] {
  const out: HeardChar[] = [];
  words.forEach((word, index) => {
    const letters = chars(word.text);
    letters.forEach((ch, k) => out.push({ ch, word: index, time: word.start + ((word.end - word.start) * k) / letters.length }));
  });
  return out;
}

/** 가사 글자 i 에 맞은 받아쓰기 글자 번호(같은 글자일 때만, 없으면 -1). 편집 거리(삽입·삭제·바꿈 1)의 최소 경로. */
export function matchChars(lyric: string[], heard: string[]): number[] {
  const n = lyric.length;
  const m = heard.length;
  const matched = new Array<number>(n).fill(-1);
  if (!n || !m) return matched;
  // 0: 대각선(같음·바꿈), 1: 가사만(받아쓰기에 없음), 2: 받아쓰기만
  const move = new Uint8Array((n + 1) * (m + 1));
  let prev = new Uint32Array(m + 1);
  let row = new Uint32Array(m + 1);
  for (let j = 0; j <= m; j++) {
    prev[j] = j;
    move[j] = 2;
  }
  for (let i = 1; i <= n; i++) {
    row[0] = i;
    move[i * (m + 1)] = 1;
    for (let j = 1; j <= m; j++) {
      const diagonal = prev[j - 1] + (lyric[i - 1] === heard[j - 1] ? 0 : 1);
      const up = prev[j] + 1;
      const left = row[j - 1] + 1;
      let best = diagonal;
      let dir = 0;
      if (up < best) [best, dir] = [up, 1];
      if (left < best) [best, dir] = [left, 2];
      row[j] = best;
      move[i * (m + 1) + j] = dir;
    }
    [prev, row] = [row, prev];
  }
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    const dir = move[i * (m + 1) + j];
    if (dir === 0) {
      if (lyric[i - 1] === heard[j - 1]) matched[i - 1] = j - 1;
      i--;
      j--;
    } else if (dir === 1) i--;
    else j--;
  }
  return matched;
}

/** 줄 시작을 보컬 시작 시각에 맞춘다: [시작 − 0.3초, 둘째 단어 시작) 안의 마지막 보컬 시작. 없으면 그대로. */
function snapStart(start: number, until: number, onsets: number[]): number {
  let snapped = start;
  for (const onset of onsets) {
    if (onset >= until) break;
    if (onset >= start - SNAP_BEFORE) snapped = onset;
  }
  return snapped;
}

/** 가사 줄마다 시작·끝 시각을 정한다. */
export function alignLyrics(lines: string[], transcript: Transcript): LyricLine[] {
  const heard = heardChars(transcript.words);
  const lyric: { ch: string; line: number }[] = [];
  lines.forEach((text, line) => chars(text).forEach((ch) => lyric.push({ ch, line })));
  const matched = matchChars(
    lyric.map((c) => c.ch),
    heard.map((c) => c.ch),
  );

  const found: (LyricLine | null)[] = lines.map((text, line) => {
    const indexes = lyric.map((c, i) => (c.line === line ? matched[i] : -2)).filter((j) => j !== -2);
    const hits = indexes.filter((j) => j >= 0);
    if (!indexes.length || hits.length < 2 || hits.length / indexes.length < MIN_MATCH_RATIO) return null;
    const firstWord = heard[hits[0]].word;
    const lastWord = heard[hits[hits.length - 1]].word;
    const secondWord = hits.map((j) => heard[j].word).find((word) => word > firstWord);
    const rawStart = transcript.words[firstWord].start;
    const until = secondWord !== undefined ? transcript.words[secondWord].start : rawStart + SNAP_AFTER;
    return {
      text,
      start: snapStart(rawStart, until, transcript.onsets),
      end: transcript.words[lastWord].end,
      source: "matched",
    };
  });

  // 순서가 뒤집힌 줄(같은 후렴이 다른 곳에 맞은 경우 등)은 믿지 않는다.
  let last = -Infinity;
  for (let i = 0; i < found.length; i++) {
    const line = found[i];
    if (line && line.start < last) found[i] = null;
    else if (line) last = line.start;
  }
  return fillGuesses(lines, found, transcript.duration);
}

/** 찾지 못한 줄을 앞뒤 줄 사이에 글자 수 비율로 넣고, 겹침·최소 길이를 정리한다. */
function fillGuesses(lines: string[], found: (LyricLine | null)[], duration: number): LyricLine[] {
  const result: LyricLine[] = [];
  let i = 0;
  while (i < lines.length) {
    if (found[i]) {
      result.push(found[i]!);
      i++;
      continue;
    }
    let j = i;
    while (j < lines.length && !found[j]) j++;
    const from = result.length ? result[result.length - 1].end : 0;
    const to = j < lines.length ? found[j]!.start : duration;
    const weights = lines.slice(i, j).map((text) => Math.max(chars(text).length, 1));
    const total = weights.reduce((a, b) => a + b, 0);
    let at = from;
    weights.forEach((weight, k) => {
      const length = Math.max((to - from) * (weight / total), 0);
      result.push({ text: lines[i + k], start: at, end: at + length, source: "guessed" });
      at += length;
    });
    i = j;
  }
  return result.map((line, index) => {
    const next = result[index + 1];
    const start = Math.max(0, line.start);
    const end = Math.min(
      Math.max(line.end, start + MIN_LINE_SECONDS),
      next ? Math.max(next.start, start + MIN_LINE_SECONDS) : duration,
    );
    return { ...line, start: round(start), end: round(Math.max(end, start + MIN_LINE_SECONDS)) };
  });
}

/** 화면에서 고친 줄 시각을 검사한다: 가사와 같은 줄, 시작이 차례대로, 곡 안. 잘못되면 RangeError. */
export function checkLyricLines(input: unknown, lines: string[], duration: number): LyricLine[] {
  if (!Array.isArray(input) || input.length !== lines.length)
    throw new RangeError("가사 줄 수가 맞지 않습니다. 화면을 새로 고치세요.");
  let previous = -1;
  return input.map((raw, index) => {
    const line = raw as Partial<LyricLine>;
    const start = Number(line.start);
    const end = Number(line.end);
    if (line.text !== lines[index]) throw new RangeError("가사가 바뀌었습니다. 화면을 새로 고치세요.");
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end > duration + 1) {
      throw new RangeError(`${index + 1}번 줄의 시각이 올바르지 않습니다.`);
    }
    if (start < previous) throw new RangeError(`${index + 1}번 줄이 앞 줄보다 먼저 시작합니다.`);
    previous = start;
    const source = line.source === "matched" || line.source === "guessed" || line.source === "manual" ? line.source : "manual";
    return { text: lines[index], start: round(start), end: round(end), source };
  });
}

/**
 * 화면에서 한 줄의 시작을 옮긴다(±0.1초, 탭). 끝도 같은 만큼 옮기고, 앞뒤 줄과 겹치지 않게 맞춘다. 새 배열을 돌려준다.
 */
export function moveLineStart(lines: LyricLine[], index: number, to: number): LyricLine[] {
  const line = lines[index];
  if (!line) return lines;
  const previous = lines[index - 1];
  const next = lines[index + 1];
  const min = previous ? previous.start + 0.1 : 0;
  const max = next ? next.start - 0.1 : Math.max(line.end - 0.1, line.start);
  const start = round(Math.min(Math.max(to, min), Math.max(min, max)));
  const length = Math.max(line.end - line.start, MIN_LINE_SECONDS);
  const end = round(next ? Math.min(start + length, next.start) : start + length);
  return lines.map((item, i) => {
    if (i === index) return { ...item, start, end: Math.max(end, round(start + 0.1)), source: "manual" };
    // 앞 줄이 새 시작을 넘어가면 거기서 끝낸다.
    if (i === index - 1 && item.end > start) return { ...item, end: start };
    return item;
  });
}
