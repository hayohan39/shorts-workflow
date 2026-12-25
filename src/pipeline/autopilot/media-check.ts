import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { probeMedia, runFfmpeg } from "@/pipeline/compose/ffmpeg";
import { planTimeline } from "@/pipeline/compose/timeline";
import { CHARS_PER_SECOND, countChars, MAX_VIDEO_SECONDS, TAIL_SECONDS, type Scene } from "@/pipeline/script/schema";

// 자동 운전의 파일 검사(무료, ffmpeg). Claude 는 소리를 듣지 못하므로 내레이션은 여기서만 본다:
// 읽는 속도, 중간에 끊긴 침묵, 너무 작은 소리. 발음이 맞는지는 확인하지 못한다.

/** 대본 글자 수로 어림한 길이와 이만큼(배) 넘게 다르면 잘렸거나 늘어진 것으로 본다. */
const SPEED_RANGE = { min: 0.6, max: 1.6 };
const MAX_SILENCE_SECONDS = 1.5;
const MIN_MEAN_DB = -35;
/** 화면의 95% 가 검은 채로 이만큼 이어지면(자막은 남을 수 있다) */
const BLACK_SECONDS = 0.5;
/** 끝부분 여백(TAIL_SECONDS)의 침묵은 정상이다. */
const TAIL_MARGIN = 0.5;

/** ffmpeg 필터가 stderr 에 적는 측정값을 읽는다. */
async function measure(file: string, args: string[]): Promise<string> {
  const { stderr } = await promisify(execFile)("ffmpeg", ["-hide_banner", "-nostats", "-i", file, ...args, "-f", "null", "-"], {
    maxBuffer: 16 * 1024 * 1024,
  });
  return stderr;
}

/** 측정 기록에서 소리 문제를 찾는다. */
export function audioProblems(log: string, seconds: number): string[] {
  const problems: string[] = [];
  const mean = /mean_volume:\s*(-?[\d.]+|-inf) dB/.exec(log)?.[1];
  if (!mean || mean === "-inf" || Number(mean) < MIN_MEAN_DB) problems.push(`소리가 너무 작거나 없습니다(평균 ${mean ?? "?"}dB)`);
  for (const [, end, length] of log.matchAll(/silence_end:\s*([\d.]+)\s*\|\s*silence_duration:\s*([\d.]+)/g)) {
    if (Number(end) < seconds - TAIL_SECONDS - TAIL_MARGIN)
      problems.push(`${(Number(end) - Number(length)).toFixed(1)}초부터 ${Number(length).toFixed(1)}초 동안 소리가 끊깁니다`);
  }
  return problems;
}

const AUDIO_FILTER = ["-vn", "-af", `silencedetect=n=-45dB:d=${MAX_SILENCE_SECONDS},volumedetect`];

/** 내레이션 파일이 대본대로 읽혔는지 어림으로 본다. */
export async function checkNarration(file: string, narration: string): Promise<string[]> {
  const { duration } = await probeMedia(file);
  const expected = countChars(narration) / CHARS_PER_SECOND;
  const problems = audioProblems(await measure(file, AUDIO_FILTER), duration);
  if (duration < expected * SPEED_RANGE.min || duration > expected * SPEED_RANGE.max)
    problems.push(`내레이션이 ${duration.toFixed(1)}초입니다(대본 분량으로는 ${expected.toFixed(1)}초 안팎)`);
  return problems;
}

/** 완성 영상: 크기·길이·소리·검은 화면. */
export async function checkFinal(file: string): Promise<string[]> {
  const info = await probeMedia(file);
  const problems: string[] = [];
  if (info.width !== 1080 || info.height !== 1920) problems.push(`화면 크기가 ${info.width}×${info.height} 입니다`);
  if (!(info.duration > 0) || info.duration > MAX_VIDEO_SECONDS) problems.push(`길이가 ${info.duration.toFixed(1)}초입니다`);
  if (!info.hasAudio) return [...problems, "소리가 없습니다"];
  const [audio, video] = await Promise.all([
    measure(file, AUDIO_FILTER),
    measure(file, ["-an", "-vf", `blackdetect=d=${BLACK_SECONDS}:pic_th=0.95:pix_th=0.1`]),
  ]);
  problems.push(...audioProblems(audio, info.duration));
  for (const [, start] of video.matchAll(/black_start:([\d.]+)/g)) problems.push(`${Number(start).toFixed(1)}초부터 화면이 검습니다`);
  return problems;
}

export interface SceneFrame {
  scene: number;
  jpeg: Buffer;
}

/** 완성 영상에서 장면마다 두 장(앞쪽·뒤쪽)을 뽑는다. 확대가 끝나 갈 때 잘리는 것까지 보이게. */
export async function sceneFrames(file: string, scenes: Pick<Scene, "no" | "kind" | "narration">[], seconds: number): Promise<SceneFrame[]> {
  const { scenes: planned } = planTimeline(scenes, seconds - TAIL_SECONDS);
  const shots = planned.flatMap((scene) => [0.25, 0.85].map((at) => ({ scene: scene.no, time: scene.start + scene.duration * at })));
  return Promise.all(
    shots.map(async ({ scene, time }, index) => {
      const name = path.join(path.dirname(file), `frame-${index}.jpg`);
      await runFfmpeg(
        ["-y", "-loglevel", "error", "-ss", time.toFixed(2), "-i", file, "-frames:v", "1", "-vf", "scale=540:-2", "-q:v", "4", name],
        path.dirname(file),
      );
      return { scene, jpeg: await readFile(name) };
    }),
  );
}

/** 이미지 파일·주소를 작은 JPEG 로(Claude 에게 보여 줄 참고 이미지). */
export async function smallJpeg(source: string, output: string): Promise<Buffer> {
  await runFfmpeg(["-y", "-loglevel", "error", "-i", source, "-frames:v", "1", "-vf", "scale=512:-2", "-q:v", "4", output], path.dirname(output));
  return readFile(output);
}
