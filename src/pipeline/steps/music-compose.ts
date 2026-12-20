import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { listAssets, saveAsset } from "@/pipeline/assets";
import { getChannel } from "@/pipeline/channels";
import { buildFfmpegArgs, checkOutput, probeMedia, runFfmpeg, SUBTITLE_FILE } from "@/pipeline/compose/ffmpeg";
import { composeSettings, type Episode } from "@/pipeline/episodes";
import { musicSegment } from "@/pipeline/music/rules";
import { sceneImages } from "@/pipeline/music/scenes";
import { getMusicTrack } from "@/pipeline/music/track";
import { buildLyricAss, lyricCues, musicTimeline } from "@/pipeline/music/video";
import { defaultComposeDeps, download, type ComposeDeps } from "@/pipeline/steps/compose";

// 하박 영상 합성(음악형의 compose): 음원 구간 + 장면 이미지(구성의 경계에서 바뀜) + 노래방식 가사 자막 → 1080×1920 MP4.
// 비용이 들지 않는다. 가사 시각이나 이미지를 바꿨으면 "다시 합성" 으로 몇 번이고 돌린다.

export async function runMusicComposeStep(
  episode: Episode,
  options: { progress?: (text: string) => Promise<void>; deps?: ComposeDeps } = {},
): Promise<{ assetId: number; seconds: number }> {
  const progress = options.progress ?? (async () => {});
  const track = await getMusicTrack(episode.id);
  if (!track) throw new Error("음원이 없습니다.");
  if (!track.lyricLines?.length) throw new Error("가사 줄 시각이 없습니다. 가사를 맞추고 확정하세요.");
  const plan = track.imagePlan;
  if (!plan) throw new Error("이미지 구성이 없습니다. 이미지를 먼저 만드세요.");
  const images = sceneImages(await listAssets(episode.id, "image"), plan.version);
  const missing = plan.scenes.filter((scene) => !images.has(scene.no)).map((scene) => scene.no);
  if (missing.length) throw new Error(`장면 ${missing.join("·")}번 이미지가 없습니다. 이미지를 먼저 끝내세요.`);

  const segment = musicSegment(track);
  const timeline = musicTimeline(plan.scenes, segment);
  const deps = options.deps ?? defaultComposeDeps();
  const dir = await mkdtemp(path.join(os.tmpdir(), `music-compose-${episode.id}-`));
  try {
    await progress("음원·이미지 내려받는 중");
    const files = new Map<number, string>();
    // ffmpeg 는 이미지 형식을 확장자로 고른다. 직접 올린 이미지는 png·webp 일 수 있어 주소의 확장자를 따른다.
    const extension = (url: string, fallback: string) => path.extname(new URL(url).pathname).toLowerCase() || fallback;
    const audioName = `audio${extension(track.audioUrl, ".mp3")}`;
    await Promise.all([
      ...plan.scenes.map(async (scene) => {
        const url = images.get(scene.no)!.url!;
        const name = `scene-${scene.no}${extension(url, ".jpg")}`;
        await download(url, path.join(dir, name), deps.fetchImpl);
        files.set(scene.no, name);
      }),
      download(track.audioUrl, path.join(dir, audioName), deps.fetchImpl),
    ]);

    const channel = await getChannel(episode.channel);
    const cues = lyricCues(track.lyricLines, segment);
    const { subtitleFont } = composeSettings(episode, channel);
    await writeFile(path.join(dir, SUBTITLE_FILE), buildLyricAss(cues, timeline.total, channel?.videoNotice, subtitleFont));

    await progress(`영상 합성 중 (${timeline.total.toFixed(1)}초 영상, 보통 1분 안팎)`);
    await runFfmpeg(
      buildFfmpegArgs(timeline, { scenes: files, narration: audioName, output: "final.mp4", audioStart: segment.start }),
      dir,
    );
    const info = await probeMedia(path.join(dir, "final.mp4"));
    const problems = checkOutput(info, timeline.total);
    if (problems.length) throw new Error(`합성 결과 검사 실패: ${problems.join(", ")}`);

    await progress("영상 저장 중");
    const { url } = await deps.put(`music/${episode.id}/final.mp4`, await readFile(path.join(dir, "final.mp4")), "video/mp4");
    const asset = await saveAsset({
      episodeId: episode.id,
      kind: "final",
      model: null,
      credits: 0,
      url,
      meta: {
        planVersion: plan.version,
        seconds: Math.round(info.duration * 100) / 100,
        segmentStart: segment.start,
        lyricLines: cues.length,
        sceneAssetIds: plan.scenes.map((scene) => images.get(scene.no)!.id),
        subtitleFont,
      },
    });
    return { assetId: asset.id, seconds: info.duration };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
