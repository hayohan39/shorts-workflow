import { countChars } from "@/pipeline/script/schema";
import type { Timeline } from "@/pipeline/compose/timeline";

// 자막(ASS). 대본에서 직접 만든다(음성 인식 없음). 장면 안에서는 문장·줄 단위로 나누고
// 글자 수 비율로 시간을 나눈다. 숫자·연도는 노란색으로 강조하고, 하단에 고지를 계속 띄운다.

export const FONT_NAME = "Noto Sans CJK KR";
/** 한 줄 최대 글자 수(공백 포함). 1080px 폭에서 72px 글씨 기준. */
export const LINE_MAX = 16;

/** 채널 설정의 자막 글씨 크기(px, 1080px 폭 기준): 44~88, 2px 단위. 기본 72. */
export const SUBTITLE_FONT = { min: 44, max: 88, step: 2, default: 72 } as const;

export function isSubtitleFont(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= SUBTITLE_FONT.min &&
    value <= SUBTITLE_FONT.max &&
    value % SUBTITLE_FONT.step === 0
  );
}

/** 글씨 크기에 맞춘 한 줄 최대 글자 수: 72px 16자를 기준으로 반비례(64px 18자, 56px 20자). */
export function lineMaxFor(font: number): number {
  return Math.floor((LINE_MAX * 72) / font);
}

const YELLOW = "&H0000FFFF&";

/** 0:00:01.23 형식(ASS 는 1/100초). */
export function assTime(seconds: number): string {
  const cs = Math.max(0, Math.round(seconds * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  const c = cs % 100;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(c).padStart(2, "0")}`;
}

/** ASS 제어 문자({ } \)가 자막 글자로 보이게 바꾼다. */
export function escapeText(text: string): string {
  return text.replace(/\\/g, "＼").replace(/\{/g, "｛").replace(/\}/g, "｝");
}

/** 노란색으로 강조하는 숫자·연도·퍼센트(단위 포함). 작업실 미리보기도 같은 규칙을 쓴다. */
export const HIGHLIGHT_PATTERN = /\d[\d,.]*\s?(?:%|퍼센트|년|배|명|개|mg|ml)?/g;

/** 숫자·연도·퍼센트를 노란색으로. */
export function highlightNumbers(text: string): string {
  return escapeText(text).replace(HIGHLIGHT_PATTERN, (match) => `{\\c${YELLOW}}${match}{\\r}`);
}

/** 문장 단위로 자른 뒤 줄 길이에 맞춰 공백에서 나눈다. */
export function splitLines(text: string, max = LINE_MAX): string[] {
  const lines: string[] = [];
  for (const sentence of text.split(/(?<=[.?!。？！])\s+/).filter(Boolean)) {
    let line = "";
    for (const word of sentence.split(/\s+/)) {
      if (line && [...`${line} ${word}`].length > max) {
        lines.push(line);
        line = word;
      } else {
        line = line ? `${line} ${word}` : word;
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

export interface Cue {
  start: number;
  end: number;
  lines: string[];
}

// ── 자막 나누기: 한국어 끝맺음에 맞춰 ──
// 자막 하나는 두 줄까지. 문장이 끝나면 자막도 끝나고(두 문장을 한 자막에 섞지 않는다), 긴 문장은 쉼표 → 연결어미(~고·~지만·~는데·~면…)
// → 띄어쓰기 순으로 끊는다. 두 줄은 길이를 고르게, 한두 단어만 따로 떨어지는 자막·줄은 피한다.

const width = (text: string) => [...text].length;

/** 이 단어 뒤에서 끊기 좋은 정도: 쉼표 2, 연결어미 1, 그 밖 0. */
const CONNECTIVE = /(?:고|며|면|서|니|지만|는데|은데|던데|니까|도록|려고|다가|거나|면서|듯이|자마자|라서|이라|인데)$/;
function breakScore(word: string): number {
  if (/[,，、]$/.test(word)) return 2;
  return CONNECTIVE.test(word) ? 1 : 0;
}

/** 단어들을 한 줄 또는 고르게 두 줄로(줄마다 lineMax 이하). 두 줄로도 안 되면 null. */
function wrapTwo(words: string[], lineMax: number): string[] | null {
  const text = words.join(" ");
  if (width(text) <= lineMax) return [text];
  let best: { lines: string[]; cost: number } | null = null;
  for (let i = 1; i < words.length; i++) {
    const first = words.slice(0, i).join(" ");
    const second = words.slice(i).join(" ");
    if (width(first) > lineMax || width(second) > lineMax) continue;
    // 길이 차이가 적을수록, 쉼표·연결어미 뒤일수록 좋다(연결어미는 글자 4개, 쉼표는 8개 차이만큼 낫다).
    const cost = Math.abs(width(first) - width(second)) - breakScore(words[i - 1]) * 4;
    if (!best || cost < best.cost) best = { lines: [first, second], cost };
  }
  return best?.lines ?? null;
}

/**
 * 한 문장을 자막(두 줄 이하) 여러 개로. 가능한 나눔을 모두 비교해(문장은 짧아 단어 수가 적다) 비용이 가장 작은 것을 고른다.
 * 자막 하나마다 30(자막 수를 줄인다), 짧은 자막(10자 미만, 문장 전체가 아니면) 25, 자막 길이가 평균에서 벗어난 만큼(제곱/40),
 * 문장 중간에서 끊을 때 절 경계(쉼표·연결어미) 뒤면 −8×점수, 아니면(구 한가운데) +20.
 */
const boundaryCost = (score: number) => (score ? -8 * score : 20);

function sentenceCaptions(words: string[], lineMax: number): string[][] {
  const n = words.length;
  const span = (i: number, j: number) => wrapTwo(words.slice(i, j), lineMax);
  // 필요한 최소 자막 수로 평균 길이를 잡는다.
  const fewest: number[] = [0, ...Array<number>(n).fill(Infinity)];
  for (let j = 1; j <= n; j++) {
    for (let i = j - 1; i >= 0 && span(i, j); i--) fewest[j] = Math.min(fewest[j], fewest[i] + 1);
  }
  // 한 단어가 두 줄보다 길면(드묾) 예전 방식대로 글자 수로 자른다.
  if (!Number.isFinite(fewest[n])) return [splitLines(words.join(" "), lineMax)];
  const average = width(words.join(" ")) / fewest[n];
  const best: { cost: number; from: number; lines: string[] }[] = [{ cost: 0, from: -1, lines: [] }];
  for (let j = 1; j <= n; j++) {
    best[j] = { cost: Infinity, from: -1, lines: [] };
    for (let i = j - 1; i >= 0; i--) {
      const lines = span(i, j);
      if (!lines) break; // 더 앞에서 시작하면 더 길어지므로 두 줄을 넘는다
      const size = width(lines.join(" "));
      const cost =
        best[i].cost +
        30 +
        (size < 10 && !(i === 0 && j === n) ? 25 : 0) +
        (size - average) ** 2 / 40 +
        (j < n ? boundaryCost(breakScore(words[j - 1])) : 0);
      if (cost < best[j].cost) best[j] = { cost, from: i, lines };
    }
  }
  const groups: string[][] = [];
  for (let j = n; j > 0; j = best[j].from) groups.unshift(best[j].lines);
  return groups;
}

/** 내레이션 → 자막 묶음(각 1~2줄). 문장마다 따로 나눈다. */
export function captionGroups(text: string, lineMax = LINE_MAX): string[][] {
  return text
    .split(/(?<=[.?!。？！])\s+/)
    .map((sentence) => sentence.trim().split(/\s+/).filter(Boolean))
    .filter((words) => words.length)
    .flatMap((words) => sentenceCaptions(words, lineMax));
}

/** 한 줄 가사·짧은 글을 한 줄 또는 고르게 두 줄로(두 줄로 안 되면 글자 수로). */
export function captionLines(text: string, lineMax = LINE_MAX): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  return wrapTwo(words, lineMax) ?? splitLines(text, lineMax);
}

/** 장면마다 자막을 문장·절 단위로 나눈다. 시간은 그 장면의 말하는 시간을 글자 수 비율로 나눈다. */
export function buildCues(timeline: Timeline, lineMax = LINE_MAX): Cue[] {
  const cues: Cue[] = [];
  for (const scene of timeline.scenes) {
    const groups = captionGroups(scene.narration, lineMax);
    const weights = groups.map((group) => Math.max(countChars(group.join("")), 1));
    const sum = weights.reduce((a, b) => a + b, 0);
    let start = scene.start;
    groups.forEach((group, index) => {
      const length = (scene.speech * weights[index]) / sum;
      // 마지막 묶음은 장면 끝까지 남긴다(다음 장면 자막과 겹치지 않게 장면 길이 안에서).
      const end = index === groups.length - 1 ? scene.start + scene.duration : start + length;
      cues.push({ start, end, lines: group });
      start += length;
    });
  }
  return cues;
}

/** ASS 파일 하나: 화면 크기·스타일(고지 스타일은 늘 포함)·이벤트. notice 를 주면 영상 내내 맨 아래에 띄운다. */
export function assDocument(styles: string[], events: string[], notice: string, total: number): string {
  const header = [
    "[Script Info]",
    "ScriptType: v4.00+",
    "PlayResX: 1080",
    "PlayResY: 1920",
    "WrapStyle: 2",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    ...styles,
    // 고지: 작은 글씨 + 반투명 상자, 맨 아래.
    `Style: Notice,${FONT_NAME},36,&H00FFFFFF,&H000000FF,&H80000000,&H80000000,0,0,0,0,100,100,0,0,3,8,0,2,80,80,150,1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];
  const noticeEvent = notice.trim()
    ? [`Dialogue: 1,${assTime(0)},${assTime(total)},Notice,,0,0,0,,${escapeText(notice.trim())}`]
    : [];
  return [...header, ...noticeEvent, ...events, ""].join("\n");
}

/** notice: 영상 내내 맨 아래에 띄우는 채널 고지(채널 설정). 비우면 띄우지 않는다. font: 채널 설정의 자막 글씨 크기(px). */
export function buildAss(timeline: Timeline, notice = "", font: number = SUBTITLE_FONT.default): string {
  // 본문 자막: 흰 글씨 + 두꺼운 검은 테두리, 하단 중앙(유튜브 쇼츠 하단 UI 위).
  const caption = `Style: Caption,${FONT_NAME},${font},&H00FFFFFF,&H000000FF,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,6,0,2,80,80,520,1`;
  const events = buildCues(timeline, lineMaxFor(font)).map(
    (cue) =>
      `Dialogue: 0,${assTime(cue.start)},${assTime(cue.end)},Caption,,0,0,0,,${cue.lines.map(highlightNumbers).join("\\N")}`,
  );
  return assDocument([caption], events, notice, timeline.total);
}
