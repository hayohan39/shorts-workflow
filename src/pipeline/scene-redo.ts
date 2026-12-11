import { query } from "@/lib/db";
import { listAssets } from "@/pipeline/assets";
import { CLIP_MODEL } from "@/pipeline/clips/episode";
import { getEpisode, type Episode } from "@/pipeline/episodes";
import { latestScript } from "@/pipeline/scripts";
import { isBusy } from "@/pipeline/status";
import { scenesDone } from "@/pipeline/steps/render";

// 장면 하나만 다시 만들기(생성형 쇼츠): 고친 프롬프트로 그 장면의 AI 영상·이미지를 새로 만든다.
//   1) 지금 생성물을 "물러남(retired)"으로 표시하고 새 프롬프트(redoPrompt)를 함께 적는다.
//      지우지 않는 것은 이번 달 크레딧 합계에 그대로 들어가야 해서다.
//   2) 장면 생성(render)을 돌리면 빠진 그 장면만, 적어 둔 프롬프트로 만든다(steps/render.ts).
//   3) 합성한 영상이 있었으면 다시 합성한다(크레딧 없음).

export const SCENE_PROMPT_MAX = 2000;

/** 장면을 다시 만들 수 있는 상태: 생성형, 장면 생성 뒤(합성 전·영상 검토), 도는 단계 없음. */
export function canRedoScenes(episode: Pick<Episode, "route" | "status" | "step" | "stepState" | "updatedAt">): boolean {
  return episode.route === "ai" && (episode.status === "rendering" || episode.status === "video_review") && !isBusy(episode);
}

/** 그 장면의 지금 생성물을 물리고 새 프롬프트를 적는다. 안 되면 이유와 함께 RangeError. */
export async function prepareSceneRedo(episodeId: number, sceneNo: number, promptInput: string): Promise<void> {
  const prompt = promptInput.trim();
  if (!prompt) throw new RangeError("프롬프트를 입력하세요.");
  if (prompt.length > SCENE_PROMPT_MAX) throw new RangeError(`프롬프트는 ${SCENE_PROMPT_MAX}자 이내로 입력하세요.`);
  const episode = await getEpisode(episodeId);
  if (!episode) throw new RangeError("쇼츠를 찾을 수 없습니다.");
  if (!canRedoScenes(episode))
    throw new RangeError("장면을 만든 뒤(합성 전이나 영상 검토 중), 도는 단계가 없을 때 다시 만들 수 있습니다.");
  const script = await latestScript(episodeId);
  if (!script?.scenes.some((scene) => scene.no === sceneNo)) throw new RangeError("장면을 찾을 수 없습니다.");
  const asset = scenesDone(await listAssets(episodeId), script.version).get(sceneNo);
  if (!asset) throw new RangeError("아직 만들지 않은 장면입니다. 장면 생성을 돌리세요.");
  if (asset.model === CLIP_MODEL) throw new RangeError("무료 클립 장면은 클립을 바꾸세요.");
  await query(
    `update assets set meta = meta || jsonb_build_object('retired', true, 'redoPrompt', $2::text, 'retiredAt', now())
      where id = $1`,
    [asset.id, prompt],
  );
}
