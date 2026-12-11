import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Timeline } from "@/pipeline/compose/timeline";

// ffmpeg 로 장면·내레이션·자막을 합쳐 1080×1920·30fps MP4 를 만든다.
//   영상 장면: 화면을 꽉 채우게 자르고, 원본이 장면(내레이션)보다 짧으면 최대 MAX_SLOWDOWN 배까지 느리게 재생하고,
//     그래도 모자라면 처음부터 다시 돈다(예전에는 마지막 프레임을 멈춰 늘려 영상이 끊겨 보였다). 원본 소리는 쓰지 않는다.
//   이미지 장면: 2배로 키운 뒤 천천히 확대하면서 좌우로 조금씩 이동(장면마다 방향을 바꾼다).
//   소리: 내레이션만(음악형은 음원 구간 + 앞뒤 페이드), 음량 정규화(-14 LUFS) 후 영상 길이에 맞춘다.
//   자막: 같은 폴더의 subs.ass 를 입힌다(경로 이스케이프를 피하려고 ffmpeg 를 그 폴더에서 실행한다).

const run = promisify(execFile);

export const WIDTH = 1080;
export const HEIGHT = 1920;
export const FPS = 30;
export const SUBTITLE_FILE = "subs.ass";

export interface ComposeInputs {
  /** 장면 번호 → 파일 경로(작업 폴더 기준 상대 경로도 된다). */
  scenes: Map<number, string>;
  /** 소리 파일. 내레이션, 또는 음악형이면 음원. */
  narration: string;
  output: string;
  /** 음악형: 음원의 이 시각(초)부터 영상 길이만큼 쓰고, 앞뒤를 짧게 페이드한다. */
  audioStart?: number;
  /** 영상 장면의 원본 길이(초, 장면 번호 → 초). 모르면 느리게 하지 않고 반복만 한다. */
  videoSeconds?: Map<number, number>;
}

/** 영상 장면을 늦출 수 있는 최대 배율(2 = 절반 속도). 이보다 느리면 어색해서, 넘는 만큼은 처음부터 다시 돈다. */
export const MAX_SLOWDOWN = 2;

/** 원본을 장면 길이에 맞추는 재생 배율(1 = 그대로, 2 = 절반 속도). 원본이 더 길면 1(앞부분만 쓴다). */
export function slowdownFor(sourceSeconds: number | undefined, sceneSeconds: number): number {
  if (!sourceSeconds || sourceSeconds <= 0 || sourceSeconds >= sceneSeconds) return 1;
  return Math.min(sceneSeconds / sourceSeconds, MAX_SLOWDOWN);
}

/** 음악 구간 끝을 부드럽게 줄이는 길이(초). */
export const MUSIC_FADE_OUT = 1.5;

const fill = `scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=increase,crop=${WIDTH}:${HEIGHT},setsar=1`;

export function buildFfmpegArgs(timeline: Timeline, inputs: ComposeInputs): string[] {
  const args = ["-y", "-hide_banner", "-loglevel", "error"];
  const filters: string[] = [];
  timeline.scenes.forEach((scene, index) => {
    const file = inputs.scenes.get(scene.no);
    if (!file) throw new Error(`${scene.no}번 장면 파일이 없습니다.`);
    const d = scene.duration.toFixed(3);
    if (scene.kind === "video") {
      const slow = slowdownFor(inputs.videoSeconds?.get(scene.no), scene.duration);
      // 끝없이 반복 입력(-stream_loop -1)해 두고 장면 길이에서 자른다 → 늦춰도 모자라면 처음부터 다시 돈다.
      args.push("-stream_loop", "-1", "-i", file);
      filters.push(
        `[${index}:v]${slow > 1 ? `setpts=${slow.toFixed(3)}*PTS,` : ""}${fill},fps=${FPS},trim=duration=${d},setpts=PTS-STARTPTS,format=yuv420p[v${index}]`,
      );
    } else {
      const frames = Math.max(1, Math.round(scene.duration * FPS));
      // 짝수 번째 이미지는 왼쪽→오른쪽, 홀수 번째는 오른쪽→왼쪽으로 이동.
      const x = index % 2 === 0 ? `(iw-iw/zoom)*on/${frames}` : `(iw-iw/zoom)*(1-on/${frames})`;
      args.push("-loop", "1", "-framerate", String(FPS), "-t", d, "-i", file);
      filters.push(
        `[${index}:v]scale=${WIDTH * 2}:${HEIGHT * 2}:force_original_aspect_ratio=increase,crop=${WIDTH * 2}:${HEIGHT * 2},` +
          `zoompan=z='1+0.12*on/${frames}':x='${x}':y='ih/2-(ih/zoom/2)':d=1:s=${WIDTH}x${HEIGHT}:fps=${FPS},` +
          `trim=duration=${d},setpts=PTS-STARTPTS,setsar=1,format=yuv420p[v${index}]`,
      );
    }
  });
  const audioIndex = timeline.scenes.length;
  if (inputs.audioStart !== undefined) args.push("-ss", inputs.audioStart.toFixed(3));
  args.push("-i", inputs.narration);
  const labels = timeline.scenes.map((_, index) => `[v${index}]`).join("");
  filters.push(`${labels}concat=n=${timeline.scenes.length}:v=1:a=0[vcat]`);
  filters.push(`[vcat]ass=${SUBTITLE_FILE}[vout]`);
  const fade =
    inputs.audioStart !== undefined
      ? `afade=t=in:d=0.2,afade=t=out:st=${Math.max(0, timeline.total - MUSIC_FADE_OUT).toFixed(3)}:d=${MUSIC_FADE_OUT},`
      : "";
  filters.push(`[${audioIndex}:a]${fade}loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,apad[aout]`);
  args.push(
    "-filter_complex",
    filters.join(";"),
    "-map",
    "[vout]",
    "-map",
    "[aout]",
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-crf",
    "20",
    "-pix_fmt",
    "yuv420p",
    "-r",
    String(FPS),
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-movflags",
    "+faststart",
    "-t",
    timeline.total.toFixed(3),
    inputs.output,
  );
  return args;
}

export async function runFfmpeg(args: string[], cwd: string): Promise<void> {
  try {
    await run("ffmpeg", args, { cwd, maxBuffer: 16 * 1024 * 1024 });
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr ?? "";
    throw new Error(`ffmpeg 실패: ${stderr.trim().split("\n").slice(-5).join(" / ") || String(error)}`);
  }
}

export interface MediaInfo {
  duration: number;
  width: number | null;
  height: number | null;
  hasAudio: boolean;
}

export async function probeMedia(file: string): Promise<MediaInfo> {
  const { stdout } = await run("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "stream=codec_type,width,height:format=duration",
    "-of",
    "json",
    file,
  ]);
  const json = JSON.parse(stdout) as {
    streams?: { codec_type?: string; width?: number; height?: number }[];
    format?: { duration?: string };
  };
  const video = json.streams?.find((stream) => stream.codec_type === "video");
  return {
    duration: Number(json.format?.duration ?? 0),
    width: video?.width ?? null,
    height: video?.height ?? null,
    hasAudio: !!json.streams?.some((stream) => stream.codec_type === "audio"),
  };
}

/** 결과 검사: 해상도·길이·소리. 문제가 있으면 이유 목록. */
export function checkOutput(info: MediaInfo, expectedSeconds: number): string[] {
  const problems: string[] = [];
  if (info.width !== WIDTH || info.height !== HEIGHT)
    problems.push(`해상도 ${info.width}×${info.height} (기대 ${WIDTH}×${HEIGHT})`);
  if (Math.abs(info.duration - expectedSeconds) > 0.6) {
    problems.push(`길이 ${info.duration.toFixed(2)}초 (기대 ${expectedSeconds.toFixed(2)}초)`);
  }
  if (!info.hasAudio) problems.push("소리가 없습니다");
  return problems;
}
