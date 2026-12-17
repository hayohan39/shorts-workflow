import { describe, expect, it } from "vitest";
import { isFocus, previewAt, selectedFocus, trackBirds } from "@/pipeline/clips/focus";

describe("새새 열매 구도", () => {
  it("양쪽 끝에 있는 새를 모두 담고, 하나라도 놓친 시점이 있으면 원본을 쓴다", () => {
    const boxes = [[0, 0.25, 0.15, 0.75], [0.8, 0.2, 1, 0.8]];
    expect(trackBirds([boxes])?.width).toBe(1);
    expect(trackBirds([boxes, [], boxes])).toBeNull();
    expect(trackBirds([])).toBeNull();
  });

  it("이동 범위에 여백을 두고 0.5초 사이를 보간하며 끝에서는 멈춘다", () => {
    const track = trackBirds([0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6].map(x => [[x, 0.3, x + 0.1, 0.6]]))!;
    expect(previewAt(track, 0).corner.x).toBe(0);
    expect(previewAt(track, 1.75).center.x).toBeCloseTo(0.4);
    expect(previewAt(track, 8)).toEqual(previewAt(track, 3));
    expect(selectedFocus({ birdFocus: track })).toEqual(track);
    expect(selectedFocus({ birdFocus: track, framing: "whole" })).toBeUndefined();
  });

  it("범위 밖 좌표와 잘못된 크기, 문자열은 필터에 넣지 않는다", () => {
    const frame = { width: 0.5, height: 1, points: [{ x: 0.2, y: 0.5 }] };
    expect(isFocus(frame)).toBe(true);
    expect(isFocus({ ...frame, width: 0 })).toBe(false);
    expect(isFocus({ ...frame, points: [{ x: 2, y: -1 }] })).toBe(false);
    expect(isFocus({ ...frame, points: Array(61).fill({ x: 0, y: 0 }) })).toBe(false);
    expect(selectedFocus({ framing: { ...frame, height: "crop" } })).toBeUndefined();
  });
});
