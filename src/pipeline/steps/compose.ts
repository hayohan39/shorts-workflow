import { selectedFocus, type Focus } from "@/pipeline/clips/focus";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { getChannel } from "@/pipeline/channels";
import { buildAss } from "@/pipeline/compose/ass";
import { buildFfmpegArgs, checkOutput, probeMedia, runFfmpeg, SUBTITLE_FILE } from "@/pipeline/compose/ffmpeg";
import { planTimeline } from "@/pipeline/compose/timeline";
import { composeSettings, type Episode } from "@/pipeline/episodes";
import { listAssets, saveAsset } from "@/pipeline/assets";
import { createBlobPut, readBlobToken, type BlobPut } from "@/pipeline/providers/blob";
import { scenesDone } from "@/pipeline/steps/render";
import { MAX_VIDEO_SECONDS } from "@/pipeline/script/schema";
import { latestScript } from "@/pipeline/scripts";

// 영상 합성(⑥): 장면들 + 가장 최근 내레이션 + 대본 자막 → 1080×1920 MP4 → 검사 → Blob → assets(kind=final).
// 비용이 들지 않는다. 내레이션을 다시 만들었거나 자막 규칙을 바꿨으면 "다시 합성" 으로 몇 번이고 돌린다.

export interface ComposeDeps {
  put: BlobPut;
  fetchImpl?: typeof fetch;
}

export function defaultComposeDeps(): ComposeDeps {
  return { put: createBlobPut(readBlobToken()) };
}

export async function download(url: string, file: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const response = await fetchImpl(url);
  if (!response.ok) throw new Error(`파일을 내려받지 못했습니다(${response.status}): ${url}`);
  await writeFile(file, Buffer.from(await response.arrayBuffer()));
}

export async function runComposeStep(
  episode: Episode,
  options: { progress?: (text: string) => Promise<void>; deps?: ComposeDeps } = {},
): Promise<{ assetId: number; seconds: number }> {
  const progress = options.progress ?? (async () => {});
  const script = await latestScript(episode.id);
  if (!script) throw new Error("대본이 없습니다.");
  const assets = await listAssets(episode.id);
  const scenes = scenesDone(assets, script.version);
  const missing = script.scenes.filter((scene) => !scenes.get(scene.no)?.url).map((scene) => scene.no);
  if (missing.length) throw new Error(`장면 ${missing.join("·")}번이 없습니다. 장면 생성을 먼저 끝내세요.`);
  const narration = assets.find((asset) => asset.kind === "voice" && asset.url);
  if (!narration?.url) throw new Error("내레이션이 없습니다. 내레이션을 먼저 만드세요.");
  // 대본을 다시 고쳐 새 버전이 됐으면, 예전 대본으로 만든 내레이션으로 합성하지 않는다.
  if (typeof narration.meta.scriptVersion === "number" && narration.meta.scriptVersion !== script.version) {
    throw new Error("대본이 바뀌었습니다. 바뀐 대본으로 내레이션을 다시 만드세요.");
  }

  const deps = options.deps ?? defaultComposeDeps();
  const dir = await mkdtemp(path.join(os.tmpdir(), `compose-${episode.id}-`));
  try {
    await progress("장면·내레이션 내려받는 중");
    // 장면의 종류는 실제 생성물을 따른다: 이미지 장면에 무료 클립(영상)을 넣었으면 영상으로 합성한다.
    const planned = script.scenes.map((scene) => ({
      ...scene,
      kind: scenes.get(scene.no)!.kind === "video" ? ("video" as const) : ("image" as const),
    }));
    const files = new Map<number, string>();
    await Promise.all([
      ...planned.map(async (scene) => {
        const name = `scene-${scene.no}.${scene.kind === "video" ? "mp4" : "jpg"}`;
        await download(scenes.get(scene.no)!.url!, path.join(dir, name), deps.fetchImpl);
        files.set(scene.no, name);
      }),
      download(narration.url, path.join(dir, "narration.mp3"), deps.fetchImpl),
    ]);

    const voice = await probeMedia(path.join(dir, "narration.mp3"));
    // 영상 장면의 원본 길이: 내레이션보다 짧으면 느리게 재생해 맞춘다(ffmpeg.ts 의 slowdownFor).
    const videoSeconds = new Map(
      await Promise.all(
        planned
          .filter((scene) => scene.kind === "video")
          .map(async (scene) => [scene.no, (await probeMedia(path.join(dir, files.get(scene.no)!))).duration] as const),
      ),
    );
    // 이 편의 배속(없으면 채널 기본값)만큼 내레이션을 빠르게 읽는다(합성 때 atempo, 음 높이는 그대로).
    // 장면·자막 시간도 빨라진 길이로 나눈다.
    const channel = await getChannel(episode.channel);
    const { narrationSpeed: speed, subtitleFont } = composeSettings(episode, channel);
    const timeline = planTimeline(planned, voice.duration / speed);
    // 쇼츠는 1분 미만. 내레이션 실제 길이로 정해지는 영상 길이가 넘으면 합성하지 않는다.
    if (timeline.total > MAX_VIDEO_SECONDS) {
      throw new Error(
        `내레이션이 ${(voice.duration / speed).toFixed(1)}초라 영상이 ${timeline.total.toFixed(1)}초가 됩니다(${MAX_VIDEO_SECONDS}초까지). ` +
          "대본 내레이션을 줄이고 내레이션을 다시 만드세요.",
      );
    }
    await writeFile(path.join(dir, SUBTITLE_FILE), buildAss(timeline, channel?.videoNotice, subtitleFont));

    await progress(`영상 합성 중 (${timeline.total.toFixed(1)}초 영상, 보통 1분 안팎)`);
    const fitWhole = episode.channel === "saesae";
    const focus = new Map<number, Focus>();
    if (fitWhole) {
      for (const [no, asset] of scenes) {
        const chosen = selectedFocus(asset.meta);
        if (chosen) focus.set(no, chosen);
      }
    }
    await runFfmpeg(buildFfmpegArgs(timeline, {
      scenes: files, narration: "narration.mp3", output: "final.mp4", videoSeconds, fitWhole, focus, speed,
    }), dir);
    const info = await probeMedia(path.join(dir, "final.mp4"));
    const problems = checkOutput(info, timeline.total);
    if (problems.length) throw new Error(`합성 결과 검사 실패: ${problems.join(", ")}`);

    await progress("영상 저장 중");
    const { url } = await deps.put(`episodes/${episode.id}/final.mp4`, await readFile(path.join(dir, "final.mp4")), "video/mp4");
    const asset = await saveAsset({
      episodeId: episode.id,
      kind: "final",
      model: null,
      credits: 0,
      url,
      meta: {
        scriptVersion: script.version,
        seconds: Math.round(info.duration * 100) / 100,
        narrationAssetId: narration.id,
        voiceName: narration.meta.voiceName ?? null,
        sceneAssetIds: script.scenes.map((scene) => scenes.get(scene.no)!.id),
        // 작업실이 "설정이 바뀌어 다시 합성해야 함"을 알 수 있게 합성에 쓴 값을 남긴다.
        narrationSpeed: speed,
        subtitleFont,
      },
    });
    return { assetId: asset.id, seconds: info.duration };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
