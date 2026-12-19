import { origin, SAMPLE_RATE, type Focus } from "../clips/focus";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Timeline } from "@/pipeline/compose/timeline";

// ffmpeg 로 장면·내레이션·자막을 합쳐 1080×1920·30fps MP4 를 만든다.
//   영상 장면: 화면을 꽉 채우게 자르고, 원본이 장면(내레이션)보다 짧으면 최대 MAX_SLOWDOWN 배까지 느리게 재생하고,
//     모자란 부분은 마지막 화면을 천천히 확대해 이어 간다. 원본 소리는 쓰지 않는다.
//     원본(24fps)을 늦추면 12~16fps 가 되는데, 그대로 30fps 로 맞추면 같은 프레임이 2~3장씩 불규칙하게 반복돼
//     화면이 덜덜 떨린다(2026-12-12 #16 실측: 평균 5px 이동이 0px·10px 로 번갈아 튐). 앞뒤 프레임을 섞어 30fps 로 채운다.
//   이미지 장면: 천천히 확대하면서 좌우로 조금씩 이동(장면마다 방향을 바꾼다). zoompan 은 자르는 위치·크기를 정수 픽셀로
//     반올림해 프레임마다 0.5~1px 씩 흔들렸다(움직임 자체는 프레임당 0.3px). perspective 로 소수점 좌표를 보간해 부드럽게 옮긴다.
//   화면 채우기(frameScene): 가로가 긴 소재(무료 클립의 16:9 영상·사진)를 9:16 으로 꽉 채우면 폭의 1/3 만 남아 피사체가
//     잘렸다(2026-12-12 새새 열매). 새새 열매는 자르지 않고(사진은 잘리지 않을 만큼만 확대), 다른 채널은 가운데 정사각형을 화면 폭에 맞추고, 남는 위아래는 같은 소재를 흐리게 깔아 채운다.
//     세로 9:16 소재(AI 장면)는 그대로 꽉 차서 예전과 같다.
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
  /** 내레이션 배속(채널 설정, 1이면 그대로). 음 높이는 그대로 두고 빠르게 한다(atempo). */
  speed?: number;
  /** 새새 열매는 가장자리까지 원본을 보존한다. */
  fitWhole?: boolean;
  focus?: Map<number, Focus>;
  /** 영상 장면의 원본 길이(초, 장면 번호 → 초). 모르면 원래 속도로 재생한다. */
  videoSeconds?: Map<number, number>;
}

/** 영상 장면을 늦출 수 있는 최대 배율(2 = 절반 속도). 이보다 느리면 어색해서, 넘는 부분은 마지막 화면을 사용한다. */
export const MAX_SLOWDOWN = 2;

/** 원본을 장면 길이에 맞추는 재생 배율(1 = 그대로, 2 = 절반 속도). 원본이 더 길면 1(앞부분만 쓴다). */
export function slowdownFor(sourceSeconds: number | undefined, sceneSeconds: number): number {
  if (!sourceSeconds || sourceSeconds <= 0 || sourceSeconds >= sceneSeconds) return 1;
  return Math.min(sceneSeconds / sourceSeconds, MAX_SLOWDOWN);
}

/** 음악 구간 끝을 부드럽게 줄이는 길이(초). */
export const MUSIC_FADE_OUT = 1.5;

/** 흐린 배경: 화면을 꽉 채우게 자른 뒤 작게 줄여 흐리고 다시 키운다(크게 흐리는 것보다 빠르다). 조금 어둡게 해 앞 화면이 돋보이게. */
const BACKDROP =
  `scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=increase,crop=${WIDTH}:${HEIGHT},` +
  `scale=${WIDTH / 4}:${HEIGHT / 4},boxblur=10:2,scale=${WIDTH}:${HEIGHT},eq=brightness=-0.06,setsar=1`;
// 새새 열매의 자동·수동 구도. 각 구간에서 중심 변화량을 누적해 미리보기와 같은 선형 보간을 쓴다.
function focusCrop(focus: Focus, slow: number): string {
  const corners = focus.points.map(point => origin(focus, point));
  const axis = (key: "x" | "y") => {
    let expression = corners[0][key].toFixed(6);
    for (let i = 1; i < corners.length; i++) {
      const delta = corners[i][key] - corners[i - 1][key];
      if (Math.abs(delta) < 0.000001) continue;
      expression += `+(${delta.toFixed(6)})*clip(t*${SAMPLE_RATE}/${slow.toFixed(3)}-${i - 1},0,1)`;
    }
    return expression;
  };
  return `crop=iw*${focus.width.toFixed(6)}:ih*${focus.height.toFixed(6)}:'iw*(${axis("x")})':'ih*(${axis("y")})',`;
}

const even = (n: number) => Math.floor(n / 2) * 2;
/** 화면 안에 들어가게 줄인다. shrink 만큼 더 작게 놓으면 그만큼 확대해도 가장자리가 잘리지 않는다. */
const fit = (shrink = 1) =>
  `scale=${even(WIDTH / shrink)}:${even(HEIGHT / shrink)}:force_original_aspect_ratio=decrease,setsar=1`;

/**
 * 장면 하나를 1080×1920 화면에 놓는 필터 체인. before 는 나누기 전(속도·프레임), after 는 화면을 만든 뒤(확대·자르기).
 * 결과 라벨은 [v<index>].
 */
export function frameScene(index: number, before: string, after: string, fitWhole = false, crop = "", shrink = 1): string {
  const foreground = fitWhole ? crop + fit(shrink) : `crop='min(iw,ih)':ih,${fit()}`;
  return (
    `[${index}:v]${before}split[a${index}][b${index}];` +
    `[a${index}]${BACKDROP}[bg${index}];[b${index}]${foreground}[fg${index}];` +
    `[bg${index}][fg${index}]overlay=(W-w)/2:(H-h)/2,${after}[v${index}]`
  );
}

/** 이미지 장면이 끝날 때까지 확대하는 비율(1.12 = 12%). */
export const KEN_BURNS_ZOOM = 0.12;
/** 새새 열매 사진: 가운데로 이만큼만 천천히 확대한다. 앞 화면을 그만큼 작게 놓고 시작해 원본 가장자리가 끝까지 남는다. */
export const GENTLE_ZOOM = 0.05;

/**
 * 이미지 장면의 천천히 확대 + 좌우 이동. 매 프레임 보여 줄 영역(확대만큼 작은 사각형)의 네 꼭짓점을 소수점 좌표로 주면
 * perspective 가 그 영역을 화면 크기로 보간한다(정수 픽셀로 반올림하지 않아 떨리지 않는다). on = 출력 프레임 번호.
 * leftToRight: 짝수 번째 장면은 왼쪽→오른쪽, 홀수 번째는 오른쪽→왼쪽. null 이면 좌우로 옮기지 않고 가운데로 확대만 한다.
 */
export function kenBurns(seconds: number, leftToRight: boolean | null, zoomBy = KEN_BURNS_ZOOM): string {
  const frames = Math.max(1, Math.round(seconds * FPS));
  const progress = leftToRight === null ? "0.5" : leftToRight ? `on/${frames}` : `(1-on/${frames})`;
  const zoom = `(1+${zoomBy}*on/${frames})`;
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
    const focus = inputs.focus?.get(scene.no);
    const motion = inputs.fitWhole ? "" : `${kenBurns(scene.duration, index % 2 === 0)},`;
    if (scene.kind === "video") {
      const source = inputs.videoSeconds?.get(scene.no);
      const slow = slowdownFor(source, scene.duration);
      args.push("-i", file);
      // 원본을 되감지 않는다. 마지막 화면으로 부족한 프레임을 채우고, 긴 정지 구간에는
      // 장면 처음부터 같은 확대 효과를 걸어 영상 끝에서 구도가 갑자기 바뀌지 않게 한다.
      const pan = !source || scene.duration - source * slow > 1 / FPS
        ? motion : "";
      filters.push(
        frameScene(
          index,
          `${slow > 1 ? `setpts=${slow.toFixed(3)}*PTS,` : ""}framerate=fps=${FPS},`,
          `tpad=stop_mode=clone:stop_duration=${d},trim=duration=${d},setpts=PTS-STARTPTS,${pan}format=yuv420p`,
          inputs.fitWhole,
          focus ? focusCrop(focus, slow) : "",
        ),
      );
    } else {
      args.push("-loop", "1", "-framerate", String(FPS), "-t", d, "-i", file);
      // 새새 열매 사진은 잘리지 않을 만큼만 가운데로 천천히 확대한다(앞 화면을 그만큼 작게 놓고 시작).
      const photoMotion = inputs.fitWhole ? `${kenBurns(scene.duration, null, GENTLE_ZOOM)},` : motion;
      filters.push(
        frameScene(
          index,
          "",
          `${photoMotion}trim=duration=${d},setpts=PTS-STARTPTS,format=yuv420p`,
          inputs.fitWhole,
          focus ? focusCrop(focus, 1) : "",
          inputs.fitWhole ? 1 + GENTLE_ZOOM : 1,
        ),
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
  const tempo = inputs.speed && inputs.speed !== 1 ? `atempo=${inputs.speed},` : "";
  filters.push(`[${audioIndex}:a]${tempo}${fade}loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,apad[aout]`);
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
