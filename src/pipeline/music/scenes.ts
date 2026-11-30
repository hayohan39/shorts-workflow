import type { Asset } from "@/pipeline/assets";
import type { LyricLine } from "@/pipeline/music/lyrics";

// 하박 이미지 장면(DB 를 모르는 순수 규칙). 영상 구간을 가사 줄이 시작하는 곳에서 2~3 장면으로 나누고,
// 장면마다 이미지 하나를 쓴다(합성 때 장면이 바뀌는 순간 이미지도 바뀐다). 화면이 멈춰 있으면 이탈이 빨라 여러 장을 쓴다.

/** 장면 하나의 최소 길이(초). */
const MIN_SCENE_SECONDS = 4;

export interface MusicScene {
  no: number;
  /** 곡 처음 기준 초 */
  start: number;
  end: number;
  /** 이미지 생성 프롬프트(영어, 화면에서 고칠 수 있다). */
  prompt: string;
  /** 채널 대표 캐릭터 참고 이미지로 만드는 장면인가(예전 구성에는 없다). */
  character?: boolean;
}

export interface ImagePlan {
  /** 구성을 새로 짤 때마다 올라간다. 이미지는 이 번호로 어느 구성의 것인지 가린다. */
  version: number;
  /** 장면들이 같은 그림체로 보이게 프롬프트마다 붙이는 공통 스타일. */
  style: string;
  scenes: MusicScene[];
  /** 프롬프트를 쓴 Claude 비용(USD, 모르면 null). */
  costUsd: number | null;
}

/** 장면 수: 음원 15초마다 1장(올림), 최소 2장, 최대 12장(3분 곡 12장 약 276크레딧, 버튼에 표시). */
export const SECONDS_PER_SCENE = 15;
export const MIN_SCENES = 2;
export const MAX_SCENES = 12;
export function sceneCount(seconds: number): number {
  return Math.min(MAX_SCENES, Math.max(MIN_SCENES, Math.ceil(seconds / SECONDS_PER_SCENE)));
}

const round = (seconds: number) => Math.round(seconds * 100) / 100;

/**
 * 구간을 장면으로 나눈다. 경계는 고르게 나눈 시각에 가장 가까운 가사 줄 시작(최소 길이를 지키는 것)으로,
 * 맞는 줄이 없으면 고르게 나눈 시각 그대로. 장면마다 그 안에서 부르는 가사를 함께 돌려준다(프롬프트 재료).
 */
export function planSections(
  lines: Pick<LyricLine, "text" | "start" | "end">[],
  segment: { start: number; end: number },
  count = sceneCount(segment.end - segment.start),
): { no: number; start: number; end: number; lyrics: string[] }[] {
  const length = segment.end - segment.start;
  const starts = lines.map((line) => line.start).filter((t) => t > segment.start && t < segment.end);
  const bounds = [segment.start];
  for (let k = 1; k < count; k++) {
    const target = segment.start + (length * k) / count;
    const previous = bounds[bounds.length - 1];
    const remaining = count - k;
    const fits = (t: number) => t - previous >= MIN_SCENE_SECONDS && segment.end - t >= MIN_SCENE_SECONDS * remaining;
    const best = starts.filter(fits).sort((a, b) => Math.abs(a - target) - Math.abs(b - target))[0];
    bounds.push(best ?? Math.max(target, previous + MIN_SCENE_SECONDS));
  }
  bounds.push(segment.end);
  return bounds.slice(0, -1).map((start, i) => {
    const end = bounds[i + 1];
    return {
      no: i + 1,
      start: round(start),
      end: round(end),
      lyrics: lines.filter((line) => line.end > start && line.start < end).map((line) => line.text),
    };
  });
}

/** 지금 구성(version)의 장면별 이미지: 다시 만들기로 밀려난 것(meta.replaced)은 빼고 가장 최근 것. */
export function sceneImages(assets: Asset[], planVersion: number): Map<number, Asset> {
  const done = new Map<number, Asset>();
  for (const asset of assets) {
    if (asset.kind !== "image" || asset.sceneNo === null || !asset.url) continue;
    if (asset.meta.planVersion !== planVersion || asset.meta.replaced) continue;
    if (!done.has(asset.sceneNo)) done.set(asset.sceneNo, asset);
  }
  return done;
}
