import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { probeMedia } from "@/pipeline/compose/ffmpeg";
import { capZoom, trackBirds, type Focus } from "./focus";

/** 채택한 로컬 파일만 넘긴다. 탐지가 실패해도 클립은 원본 구도로 사용할 수 있다. */
export async function detectBirds(file: string, media: "image" | "video"): Promise<Focus | null> {
  try {
    const { stdout } = await promisify(execFile)(process.execPath, ["scripts/birds/detect.mjs", file, media], {
      timeout: 90_000, env: { PATH: process.env.PATH, NODE_ENV: "production" },
    });
    const focus = trackBirds(JSON.parse(stdout));
    return focus && capZoom(focus, await probeMedia(file));
  } catch {
    console.warn("새 위치를 분석하지 못해 원본 전체를 사용합니다.");
    return null;
  }
}
