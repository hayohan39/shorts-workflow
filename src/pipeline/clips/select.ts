import { orientationOf, type ClipCandidate, type Orientation } from "@/pipeline/clips/types";

// 후보에서 쇼츠 한 편 분량을 고른다.
//   - 클립 하나는 3초 이상. 30초를 넘는 클립은 15초 구간만 쓴다(clipSegment). 합계는 60~120초(90초 근처에서 멈춘다)
//   - 사진은 짧은 변 600px 이상이고 화면에 맞출 때 1.3배 넘게 늘리지 않아도 되는 것만(isSharpEnough), 한 장을 5초로 센다(합성 때 천천히 확대·이동해 영상처럼 쓴다)
//   - 세로 > 정사각 > 가로, 같으면 해상도가 높은 것
//   - 같은 클립(소스·ID 또는 제목·길이가 같은 것)은 하나만
//   - 소스를 번갈아 골라 한 소스에 몰리지 않게
// 길이를 모르는 후보와 링크만 있는 후보(받을 파일 없음)는 고르지 않는다(교체 후보로는 남는다).

const SELECT_RULES = { minClipSec: 3, maxClipSec: 30, trimSec: 15, minTotalSec: 60, targetTotalSec: 90, maxTotalSec: 120 };
/** 사진 한 장을 몇 초로 셀지(합계 계산용) */
export const IMAGE_SECONDS = 5;
/** 사진의 짧은 변 최소 픽셀(세로 영상에서 너무 흐려지지 않게) */
const MIN_IMAGE_SIDE = 600;
/** 사진 전체를 1080×1920 화면에 맞출 때 늘려도 되는 배율. 이보다 더 늘려야 하는 작은 사진은 뿌옇게 보인다. */
const MAX_IMAGE_UPSCALE = 1.3;

const ORIENTATION_SCORE: Record<Orientation, number> = { vertical: 3, square: 2, horizontal: 1 };

export interface Selection {
  /** 고른 순서대로 */
  selected: ClipCandidate[];
  /** 나머지(점수 순). 화면의 [교체] 후보 */
  alternates: ClipCandidate[];
  totalSec: number;
  /** 60초에 못 미치면 이유 */
  shortfall: string | null;
}

/** 방향·해상도 점수. 높을수록 먼저 고른다(교체 후보 순서에도 쓴다). */
export function clipScore(clip: ClipCandidate): number {
  const orientation = orientationOf(clip.width, clip.height);
  const shortSide = Math.min(clip.width ?? 0, clip.height ?? 0);
  const resolution = shortSide >= 1080 ? 0.5 : shortSide >= 720 ? 0.25 : 0;
  return (orientation ? ORIENTATION_SCORE[orientation] : 0) + resolution;
}

/**
 * 클립에서 쓸 구간(초). 30초 이하는 전부, 더 길면 앞쪽의 소개·로고 화면을 피해 1/4 지점부터 15초.
 * 채택할 때 이 구간만 잘라 저장한다.
 */
export function clipSegment(durationSec: number): { start: number; length: number } {
  if (durationSec <= SELECT_RULES.maxClipSec) return { start: 0, length: durationSec };
  return { start: Math.round(durationSec * 2.5) / 10, length: SELECT_RULES.trimSec };
}

/** 소재 하나가 차지하는 초(영상은 쓰는 구간, 사진은 IMAGE_SECONDS, 길이를 모르는 영상은 0). */
export function usedSeconds(clip: Pick<ClipCandidate, "durationSec" | "media">): number {
  if (clip.media === "image") return IMAGE_SECONDS;
  return clip.durationSec === null ? 0 : clipSegment(clip.durationSec).length;
}

/** 선택된 소재들의 합계(쓰는 구간 기준). */
export function totalSeconds(clips: Pick<ClipCandidate, "durationSec" | "media">[]): number {
  return clips.reduce((sum, clip) => sum + usedSeconds(clip), 0);
}

/** 화면에 넣어도 뿌옇지 않을 만큼 큰 사진인가. 소스가 알려 준 크기와, 실제로 받은 파일(채택할 때) 둘 다 이걸로 본다. */
export function isSharpEnough(size: { width: number | null; height: number | null }): boolean {
  const { width, height } = size;
  if (!width || !height || Math.min(width, height) < MIN_IMAGE_SIDE) return false;
  return Math.min(1080 / width, 1920 / height) <= MAX_IMAGE_UPSCALE;
}

export function isSelectable(clip: ClipCandidate): boolean {
  if (clip.downloadUrl === null) return false;
  if (clip.media === "image") return isSharpEnough(clip);
  return clip.durationSec !== null && clip.durationSec >= SELECT_RULES.minClipSec;
}

/** 같은 클립을 하나만 남긴다(먼저 나온 것 유지). */
export function dedupeClips(clips: ClipCandidate[]): ClipCandidate[] {
  const seen = new Set<string>();
  return clips.filter((clip) => {
    const keys = [`${clip.source}:${clip.sourceId}`];
    const title = clip.title.toLowerCase().replace(/\.[a-z0-9]{2,4}$/, "").replace(/[^\p{L}\p{N}]+/gu, "");
    if (title && clip.durationSec !== null) keys.push(`${title}:${Math.round(clip.durationSec)}`);
    if (keys.some((key) => seen.has(key))) return false;
    keys.forEach((key) => seen.add(key));
    return true;
  });
}

export function selectClips(candidates: ClipCandidate[]): Selection {
  const ranked = dedupeClips(candidates).sort((a, b) => clipScore(b) - clipScore(a));

  // 소스별 대기열(점수 순)을 돌아가며 하나씩 꺼낸다.
  const queues = new Map<string, ClipCandidate[]>();
  for (const clip of ranked.filter(isSelectable)) {
    queues.set(clip.source, [...(queues.get(clip.source) ?? []), clip]);
  }
  const selected: ClipCandidate[] = [];
  let totalSec = 0;
  while (totalSec < SELECT_RULES.targetTotalSec && [...queues.values()].some((queue) => queue.length > 0)) {
    for (const queue of queues.values()) {
      const index = queue.findIndex((clip) => totalSec + usedSeconds(clip) <= SELECT_RULES.maxTotalSec);
      if (index < 0) {
        queue.length = 0;
        continue;
      }
      const [clip] = queue.splice(index, 1);
      selected.push(clip);
      totalSec += usedSeconds(clip);
      if (totalSec >= SELECT_RULES.targetTotalSec) break;
    }
  }

  const picked = new Set(selected);
  return {
    selected,
    alternates: ranked.filter((clip) => !picked.has(clip)),
    totalSec,
    shortfall: shortfallReason(ranked, totalSec),
  };
}

function shortfallReason(ranked: ClipCandidate[], totalSec: number): string | null {
  if (totalSec >= SELECT_RULES.minTotalSec) return null;
  const usable = ranked.filter(isSelectable).length;
  if (ranked.length === 0) return "허용 라이선스의 검색 결과가 없습니다.";
  if (usable === 0) return `후보 ${ranked.length}개가 모두 길이를 모르거나 3초 미만이거나, 작은 사진이거나, 받을 수 없는 소재입니다.`;
  return `조건에 맞는 소재가 ${usable}개뿐이라 합계 ${Math.round(totalSec)}초입니다(목표 60초 이상).`;
}
