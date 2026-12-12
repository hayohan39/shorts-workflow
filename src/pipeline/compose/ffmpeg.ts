import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Timeline } from "@/pipeline/compose/timeline";

// ffmpeg 로 장면·내레이션·자막을 합쳐 1080×1920·30fps MP4 를 만든다.
//   영상 장면: 화면을 꽉 채우게 자르고, 원본이 장면(내레이션)보다 짧으면 최대 MAX_SLOWDOWN 배까지 느리게 재생하고,
//     그래도 모자라면 처음부터 다시 돈다(예전에는 마지막 프레임을 멈춰 늘려 영상이 끊겨 보였다). 원본 소리는 쓰지 않는다.
//     흔들림을 두 가지로 잡는다(2026-12-12 #16 실측):
//       1) 생성 영상 자체가 손으로 든 카메라처럼 프레임마다 0.7~3.7px 흔들린다 → 합성 전에 장면마다 흔들림 보정
//          (stabilizeArgs: vidstabdetect → vidstabtransform, 720×1280 작업본). 의도한 카메라 이동은 부드럽게 남는다.
//       2) 원본(24fps)을 늦추면 12~16fps 가 되는데, 그대로 30fps 로 맞추면 같은 프레임이 불규칙하게 반복돼 덜덜 떨린다
//          (평균 5px 이동이 0px·10px 로 번갈아 튐). 프레임 섞기(framerate)는 겹쳐 보이는 잔상이 남아, 움직임을 따라
//          중간 프레임을 새로 그리는 minterpolate(mci)로 30fps 를 채운다(작업본 해상도에서, 10초 장면에 약 50초).
//   이미지 장면: 천천히 확대하면서 좌우로 조금씩 이동(장면마다 방향을 바꾼다). zoompan 은 자르는 위치·크기를 정수 픽셀로
//     반올림해 프레임마다 0.5~1px 씩 흔들렸다(움직임 자체는 프레임당 0.3px). perspective 로 소수점 좌표를 보간해 부드럽게 옮긴다.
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

/** 영상 장면 작업본(흔들림 보정·중간 프레임 계산) 크기. 생성 영상이 720p 라 손실이 없고, 4K 무료 클립도 계산량이 일정하다. */
export const WORK_WIDTH = 720;
export const WORK_HEIGHT = 1280;

/**
 * 영상 장면 흔들림 보정 두 단계(작업 폴더에서 실행). 1단계가 프레임별 흔들림을 trf 파일에 적고, 2단계가 그만큼 되돌려
 * 작업본(720×1280, 소리 없음)을 만든다. smoothing=30: 앞뒤 1초 정도의 움직임은 의도한 카메라 이동으로 남긴다.
 * optzoom=1: 보정하며 생기는 가장자리 빈 곳이 안 보이게 필요한 만큼만 확대한다.
 */
export function stabilizeArgs(input: string, output: string): { detect: string[]; transform: string[] } {
  const work = `scale=${WORK_WIDTH}:${WORK_HEIGHT}:force_original_aspect_ratio=increase,crop=${WORK_WIDTH}:${WORK_HEIGHT},setsar=1`;
  const trf = `${output}.trf`;
  const base = ["-y", "-hide_banner", "-loglevel", "error", "-i", input];
  return {
    detect: [...base, "-vf", `${work},vidstabdetect=shakiness=5:accuracy=15:result=${trf}`, "-f", "null", "-"],
    transform: [
      ...base,
      "-vf",
      `${work},vidstabtransform=input=${trf}:smoothing=30:optzoom=1:interpol=bicubic`,
      "-an",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "14",
      "-pix_fmt",
      "yuv420p",
      output,
    ],
  };
}

/** 이미지 장면이 끝날 때까지 확대하는 비율(1.12 = 12%). */
export const KEN_BURNS_ZOOM = 0.12;

/**
 * 이미지 장면의 천천히 확대 + 좌우 이동. 매 프레임 보여 줄 영역(확대만큼 작은 사각형)의 네 꼭짓점을 소수점 좌표로 주면
 * perspective 가 그 영역을 화면 크기로 보간한다(정수 픽셀로 반올림하지 않아 떨리지 않는다). on = 출력 프레임 번호.
 * leftToRight: 짝수 번째 장면은 왼쪽→오른쪽, 홀수 번째는 오른쪽→왼쪽.
 */
export function kenBurns(seconds: number, leftToRight: boolean): string {
  const frames = Math.max(1, Math.round(seconds * FPS));
  const progress = leftToRight ? `on/${frames}` : `(1-on/${frames})`;
  const zoom = `(1+${KEN_BURNS_ZOOM}*on/${frames})`;
  const w = `(W/${zoom})`;
  const h = `(H/${zoom})`;
  const x = `((W-${w})*${progress})`;
  const y = `((H-${h})/2)`;
  return (
    `perspective=x0='${x}':y0='${y}':x1='${x}+${w}':y1='${y}':x2='${x}':y2='${y}+${h}':x3='${x}+${w}':y3='${y}+${h}'` +
    `:interpolation=cubic:eval=frame`
  );
}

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
      // minterpolate: 움직임을 따라 중간 프레임을 그려 30fps 로(반복 지점처럼 장면이 바뀌면 섞지 않는다). 늦추지 않아도 24→30fps 떨림을 없앤다.
      filters.push(
        `[${index}:v]${slow > 1 ? `setpts=${slow.toFixed(3)}*PTS,` : ""}minterpolate=fps=${FPS}:mi_mode=mci,${fill},trim=duration=${d},setpts=PTS-STARTPTS,format=yuv420p[v${index}]`,
      );
    } else {
      args.push("-loop", "1", "-framerate", String(FPS), "-t", d, "-i", file);
      filters.push(
        `[${index}:v]${fill},${kenBurns(scene.duration, index % 2 === 0)},trim=duration=${d},setpts=PTS-STARTPTS,format=yuv420p[v${index}]`,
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
