import { copy, del } from "@vercel/blob";
import { transaction } from "@/lib/db";
import { listAssets, type Asset } from "./assets";
import { CLIP_MODEL } from "./clips/episode";
import { TOPIC_MAX } from "./episodes";
import { latestScript } from "./scripts";
import { scenesDone } from "./steps/render";

interface Storage {
  duplicate: (url: string, path: string) => Promise<string>;
  discard: (urls: string[]) => Promise<void>;
}

const storage: Storage = {
  async duplicate(url, path) {
    if (!process.env.BLOB_READ_WRITE_TOKEN) throw new RangeError("수정본을 만들려면 서버에 Blob 저장소 연결이 필요합니다.");
    return (await copy(url, path, { access: "public", addRandomSuffix: true })).url;
  },
  discard: (urls) => del(urls),
};

/** 원본의 폴더를 삭제해도 수정본이 남도록 파일은 새 경로에 복사한다. AI 호출은 하지 않는다. */
export async function reeditEpisode(id: number, replace: number[], files: Storage = storage): Promise<number> {
  const [script, assets] = await Promise.all([latestScript(id), listAssets(id)]);
  if (!script?.scenes.length) throw new RangeError("원본 대본이 없습니다.");
  const done = scenesDone(assets, script.version);
  const final = assets.find((a) => a.kind === "final");
  const voice = assets.find((a) => a.kind === "voice" && a.url &&
    (final?.meta.narrationAssetId == null || a.id === final.meta.narrationAssetId));
  if (!voice || (voice.meta.scriptVersion != null && voice.meta.scriptVersion !== script.version))
    throw new RangeError("대본에 맞는 원본 내레이션이 없습니다.");
  const selected = new Set(replace);
  for (const no of selected) {
    const asset = done.get(no);
    if (asset?.kind !== "video" || asset.model === CLIP_MODEL || !script.scenes.some((s) => s.no === no))
      throw new RangeError("AI 영상 장면만 이미지로 교체할 수 있습니다.");
  }
  const reuse: Asset[] = [voice];
  const scenes = script.scenes.map((scene) => {
    if (selected.has(scene.no)) return { ...scene, kind: "image", character: false };
    const asset = done.get(scene.no);
    if (!asset?.url) throw new RangeError(`${scene.no}번 장면의 원본이 없습니다.`);
    reuse.push(asset);
    return scene;
  });
  const copied: string[] = [];
  return transaction(async (client) => {
    const { rows: [draft] } = await client.query<{ id: number }>(
      `insert into episodes (channel, route, topic, outline, target_seconds, script_direction, voice_id, voice_model, status)
       select channel, route, left('[수정 #' || id || '] ' || topic, $2), outline, target_seconds,
              script_direction, voice_id, voice_model, $3
       from episodes where id = $1 and route = 'ai' and status = 'uploaded'
         and coalesce(step_state, '') not in ('pending', 'running') for share returning id`,
      [id, TOPIC_MAX, selected.size ? "approved" : "rendering"],
    );
    if (!draft) throw new RangeError("작업이 끝난 업로드 완료 생성형 쇼츠만 복사할 수 있습니다.");
    await client.query(
      `insert into scripts (episode_id, version, research, narration, scenes, title, description, tags,
                            needs_ai_disclosure, source, warnings)
       select $1, 1, research, narration, $2, title, description, tags, needs_ai_disclosure, 'edited', warnings
       from scripts where id = $3`,
      [draft.id, JSON.stringify(scenes), script.id],
    );
    try {
      const results = await Promise.allSettled(reuse.map(async (asset) => {
        if (asset.model === CLIP_MODEL) return asset.url!;
        const name = asset.kind === "voice" ? "narration.mp3" : `scene-${asset.sceneNo}.${asset.kind === "video" ? "mp4" : "jpg"}`;
        const url = await files.duplicate(asset.url!, `episodes/${draft.id}/${name}`);
        copied.push(url);
        return url;
      }));
      for (const [i, result] of results.entries()) {
        if (result.status === "rejected") throw result.reason;
        const asset = reuse[i];
        // 비용·TTS 사용량은 원본에서만 집계한다.
        const meta = { ...asset.meta };
        for (const key of ["costUsd", "chars", "redo", "redoPrompt", "retiredAt"]) delete meta[key];
        await client.query(
          `insert into assets (episode_id, scene_no, kind, model, credits, url, status, meta)
           values ($1, $2, $3, $4, 0, $5, 'done', $6)`,
          [draft.id, asset.sceneNo, asset.kind, asset.model, result.value, { ...meta, scriptVersion: 1, originalEpisodeId: id }],
        );
      }
      return draft.id;
    } catch (error) {
      if (copied.length) await files.discard(copied).catch(() => console.warn("수정본 파일 정리 실패", draft.id));
      throw error;
    }
  });
}
