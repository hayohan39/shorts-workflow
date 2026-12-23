import { listAssets, type Asset } from "@/pipeline/assets";
import type { Episode } from "@/pipeline/episodes";
import { sceneImages } from "@/pipeline/music/scenes";
import { getMusicTrack } from "@/pipeline/music/track";
import { latestScript } from "@/pipeline/scripts";
import { scenesDone } from "@/pipeline/steps/render";

// 완성 영상이 지금 장면으로 만든 것인가. 합성한 뒤 장면을 바꾸고 다시 합성하지 않으면, 영상에는 예전 장면이 나오는데
// 설명란 출처는 새 장면으로 적힌다. 그래서 다시 합성하기 전에는 승인하지 않는다.

/** 합성에 쓴 장면(final 의 sceneAssetIds)과 지금 장면이 다른가. 기록이 없는 예전 영상은 같다고 본다. */
export function scenesChanged(final: Pick<Asset, "meta"> | undefined, scenes: { no: number }[], current: Map<number, Pick<Asset, "id">>): boolean {
  const used = final?.meta.sceneAssetIds;
  if (!Array.isArray(used)) return false;
  return scenes.length !== used.length || scenes.some((scene, i) => current.get(scene.no)?.id !== used[i]);
}

export async function needsRecompose(episode: Pick<Episode, "id" | "route">): Promise<boolean> {
  const assets = await listAssets(episode.id);
  const final = assets.find((asset) => asset.kind === "final" && asset.url);
  if (episode.route === "music") {
    const plan = (await getMusicTrack(episode.id))?.imagePlan;
    return plan ? scenesChanged(final, plan.scenes, sceneImages(assets, plan.version)) : false;
  }
  const script = await latestScript(episode.id);
  return script ? scenesChanged(final, script.scenes, scenesDone(assets, script.version)) : false;
}
