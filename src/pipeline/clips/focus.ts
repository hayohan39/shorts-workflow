// 원본의 왼쪽 위를 (0,0), 오른쪽 아래를 (1,1)로 본다. 영상은 0.5초 간격으로 중심을 보간한다.
export type Point = { x: number; y: number };
export type Focus = { width: number; height: number; points: Point[] };
export type Framing = "auto" | "whole" | Focus;
export const SAMPLE_RATE = 2;

const ratio = (n: unknown): n is number => typeof n === "number" && n >= 0 && n <= 1;
const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x));

export function isFocus(value: unknown): value is Focus {
  if (!value || typeof value !== "object") return false;
  const { width, height, points } = value as Focus;
  return ratio(width) && width >= 0.25 && ratio(height) && height >= 0.25 &&
    Array.isArray(points) && points.length > 0 && points.length <= 60 &&
    points.every(p => ratio(p?.x) && ratio(p?.y));
}

export function selectedFocus(meta: Record<string, unknown>): Focus | undefined {
  const value = meta.framing === "whole" ? null : meta.framing ?? "auto";
  const focus = value === "auto" ? meta.birdFocus : value;
  return isFocus(focus) ? focus : undefined;
}

// 같은 시점의 새를 모두 포함한다. 한 프레임이라도 놓치면 확대 대신 원본을 유지한다.
// 인접 시점까지 포함해 이동 여유를 주고, 가장 큰 구도로 크기를 고정해 확대율이 출렁이지 않게 한다.
export function trackBirds(samples: number[][][]): Focus | null {
  if (!samples.length || samples.length > 60 || samples.some(boxes => !boxes.length)) return null;
  let width = 0.56;
  let height = 0.8;
  const points = samples.map((_, i) => {
    const boxes = samples.slice(Math.max(0, i - 1), i + 2).flat();
    const left = Math.min(...boxes.map(b => b[0]));
    const top = Math.min(...boxes.map(b => b[1]));
    const right = Math.max(...boxes.map(b => b[2]));
    const bottom = Math.max(...boxes.map(b => b[3]));
    width = Math.max(width, right - left + 0.2);
    height = Math.max(height, bottom - top + 0.2);
    return { x: (left + right) / 2, y: (top + bottom) / 2 };
  });
  const focus = { width: Math.min(width, 1), height: Math.min(height, 1), points };
  return isFocus(focus) ? focus : null;
}

/** 자동 구도로 확대할 때 원본을 늘려도 되는 배율. */
const MAX_ZOOM_UPSCALE = 1.5;

/** 작은 원본은 새를 크게 자를수록 뿌예진다. 1.5배 넘게 늘려야 하면 그만큼 넓게(원본이 더 보이게) 잡는다. */
export function capZoom(focus: Focus, size: { width: number | null; height: number | null }): Focus {
  if (!size.width || !size.height) return focus;
  if (focus.height * size.height * MAX_ZOOM_UPSCALE >= 1920) return focus;
  return { ...focus, width: Math.max(focus.width, Math.min(1, 1080 / MAX_ZOOM_UPSCALE / size.width)) };
}

export function origin(focus: Focus, point: Point): Point {
  return {
    x: clamp(point.x - focus.width / 2, 0, 1 - focus.width),
    y: clamp(point.y - focus.height / 2, 0, 1 - focus.height),
  };
}

export function previewAt(focus: Focus, seconds: number) {
  const t = clamp(seconds * SAMPLE_RATE, 0, focus.points.length - 1);
  const i = Math.floor(t);
  const a = focus.points[i];
  const b = focus.points[i + 1] ?? a;
  const mix = (p: Point, q: Point) => ({ x: p.x + (q.x - p.x) * (t - i), y: p.y + (q.y - p.y) * (t - i) });
  return { center: mix(a, b), corner: mix(origin(focus, a), origin(focus, b)) };
}
