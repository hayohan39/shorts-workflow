import { transaction } from "@/lib/db";
import { listAssets } from "@/pipeline/assets";
import { CLIP_MODEL, canFillScenes, fillSceneWithClip } from "@/pipeline/clips/episode";
import { isCollectable } from "@/pipeline/clips/license";
import { channelClips, fillScenesFromPicks, listPicks } from "@/pipeline/clips/picks";
import { matchingPoolItems } from "@/pipeline/clips/pool";
import { groupWords, isBirdRecord, rankClips } from "@/pipeline/clips/relevance";
import { isSelectable } from "@/pipeline/clips/select";
import {
  episodeCollection,
  getClips,
  getCollection,
  insertClip,
  isJobBusy,
  listClips,
  sceneCollections,
  type ClipCollection,
  type StoredClip,
} from "@/pipeline/clips/store";
import type { ClipCandidate } from "@/pipeline/clips/types";
import { getEpisode, type Episode } from "@/pipeline/episodes";
import { latestScript } from "@/pipeline/scripts";
import { isBusy } from "@/pipeline/status";
import { scenesDone } from "@/pipeline/steps/render";

// 편집형 쇼츠: 장면 하나의 소재 바꾸기(무료).
//   1) 후보: 그 장면에서 새로 찾은 것(clip_collections.scene_no) → 쇼츠를 만들 때 찾고 안 쓴 것·채널 소재 풀.
//      검색어의 새와 관계없는 것과 채널의 쇼츠에서 이미 쓴 것은 빼고, 이름이 정확히 맞는 것부터 보여 준다(relevance.ts).
//   2) 고르면(chooseSwap) 그 장면의 수집에 rank = 1 로 적고, 아직 저장하지 않은 소재면 채택(Actions)한다.
//   3) 저장이 끝나면(applySwap) 고른 소재(episode_clips)를 바꾸고, 대본을 승인한 뒤면 장면에 바로 넣는다.
//      대본 검토 중이면 승인할 때 들어간다(fillScenesFromPicks).
// 저장하는 동안에는 합성을 막는다(trigger.ts, pendingSwaps). 합성한 뒤에 바꾸면 다시 합성해야 승인할 수 있다(composed.ts).

/** 장면마다 보여 줄 후보 수 */
const SWAP_CANDIDATES = 24;

type SwapState = Pick<Episode, "route" | "status" | "step" | "stepState">;

/** 내레이션 생성은 장면을 읽지 않아 그동안에도 장면을 바꿀 수 있다. */
const besidesVoice = <T extends SwapState>(episode: T): T =>
  episode.step === "voice" && isBusy(episode) ? { ...episode, step: null, stepState: null } : episode;

/** 장면 소재를 바꿀 수 있는가: 대본이 나온 뒤(검토 중 포함), 영상을 승인하기 전. */
export function canSwapScenes(episode: SwapState): boolean {
  if (episode.route !== "clips") return false;
  const state = besidesVoice(episode);
  return (state.status === "script_review" && !isBusy(state)) || canFillScenes(state);
}

export const clipKey = (clip: Pick<ClipCandidate, "source" | "sourceId">) => `${clip.source}:${clip.sourceId}`;

/** 지금 소재와 같은 새를 찾을 검색어. 관찰 자료는 제목이 확인된 종 이름이라 풀 검색어("penguin")보다 정확하다. */
function searchKeyword(pick: StoredClip | undefined): string {
  if (!pick) return "";
  return isBirdRecord(pick) ? pick.title.replace(/\s*\(.*\)\s*$/, "") : pick.keyword;
}

export interface SceneSwap {
  /** 이 장면의 최근 수집(찾는 중·저장하는 중·실패 이유) */
  collection: ClipCollection | null;
  searching: boolean;
  saving: boolean;
  /** 검색 칸에 미리 넣을 검색어(이 장면에서 마지막으로 찾은 것, 없으면 지금 소재의 이름) */
  keyword: string;
  /** 고른 소재를 내려받지 못한(아직 저장 전인) 장면인가 */
  unsaved: boolean;
  /** 대본을 승인하면 들어갈 소재. 이미 장면에 들어 있으면 null */
  waiting: StoredClip | null;
  candidates: StoredClip[];
}

/** 장면마다 지금 상황과 후보(화면용). */
export async function sceneSwaps(episode: Episode, sceneNos: number[]): Promise<Map<number, SceneSwap>> {
  const script = await latestScript(episode.id);
  const [picks, inChannel, collections, first, assets] = await Promise.all([
    listPicks(episode.id),
    channelClips(episode.channel),
    sceneCollections(episode.id),
    episodeCollection(episode.id),
    listAssets(episode.id),
  ]);
  const done = script ? scenesDone(assets, script.version) : new Map();
  const used = new Set(inChannel.map(clipKey));
  const unused = first ? await listClips(first.id) : [];
  return new Map(
    await Promise.all(
      sceneNos.map(async (no) => {
        const collection = collections.get(no) ?? null;
        const pick = picks[no - 1];
        const queries = collection?.status === "done" && collection.keywords.length ? collection.keywords : [searchKeyword(pick)];
        const pool = await matchingPoolItems(episode.channel, groupWords(queries), SWAP_CANDIDATES * 2);
        const found = collection ? await listClips(collection.id) : [];
        const seen = new Set(used);
        const candidates = [found, [...unused, ...pool]]
          .flatMap((clips) => rankClips(clips, queries))
          .filter((clip) => {
            if (seen.has(clipKey(clip)) || !isCollectable(clip) || !isSelectable(clip)) return false;
            seen.add(clipKey(clip));
            return true;
          })
          .slice(0, SWAP_CANDIDATES);
        const asset = done.get(no);
        const placed = asset?.model === CLIP_MODEL && asset.meta.clipId === pick?.id;
        return [
          no,
          {
            collection,
            searching: collection ? isJobBusy(collection.status, collection.updatedAt) : false,
            saving: collection ? isJobBusy(collection.adoptStatus, collection.updatedAt) : false,
            keyword: queries[0],
            unsaved: Boolean(pick && !pick.blobUrl) && !(first && isJobBusy(first.adoptStatus, first.updatedAt)),
            waiting: pick?.blobUrl && !placed ? pick : null,
            candidates,
          },
        ] as const;
      }),
    ),
  );
}

/**
 * 장면에 쓸 소재를 고른다. 후보는 이 쇼츠에서 찾은 것이나 이 채널의 소재 풀이어야 한다.
 * 그 장면의 수집 번호와, 내려받아 저장(채택)해야 하는지를 돌려준다. 고를 수 없으면 RangeError.
 */
export async function chooseSwap(episode: Episode, sceneNo: number, clipId: number): Promise<{ collectionId: number; adopt: boolean }> {
  if (!canSwapScenes(episode)) throw new RangeError("대본이 나온 뒤, 영상을 승인하기 전, 진행 중인 단계가 없을 때 바꿀 수 있습니다.");
  const script = await latestScript(episode.id);
  if (!script?.scenes.some((scene) => scene.no === sceneNo)) throw new RangeError("없는 장면입니다.");
  const [clip] = await getClips([clipId]);
  if (!clip) throw new RangeError("없는 소재입니다. 화면을 새로 고쳐 다시 고르세요.");
  if (!isCollectable(clip)) throw new RangeError("쓰지 않는 라이선스의 소재입니다.");
  if (!isSelectable(clip)) throw new RangeError("너무 작거나 내려받을 수 없는 소재입니다.");
  if ((await listPicks(episode.id)).some((pick) => clipKey(pick) === clipKey(clip)))
    throw new RangeError("이 쇼츠에서 이미 쓰는 소재입니다.");

  return transaction(async (client) => {
    const { rows: origins } = await client.query<{ kind: string; channel: string | null; episode_id: number | null }>(
      "select kind, channel, episode_id from clip_collections where id = $1",
      [clip.collectionId],
    );
    const origin = origins[0];
    const pool = origin?.kind === "pool" && origin.channel === episode.channel;
    if (!pool && origin?.episode_id !== episode.id) throw new RangeError("이 쇼츠나 채널 소재 풀에서 찾은 소재만 고를 수 있습니다.");

    // 같은 쇼츠에서 동시에 고르면 차례로 처리한다.
    await client.query("select id from episodes where id = $1 for update", [episode.id]);
    const { rows } = await client.query<{ id: number; status: ClipCollection["status"]; adopt_status: ClipCollection["adoptStatus"]; updated_at: Date }>(
      `select id, status, adopt_status, updated_at from clip_collections
        where episode_id = $1 and scene_no = $2 order by id desc limit 1`,
      [episode.id, sceneNo],
    );
    let target = rows[0];
    if (target && (isJobBusy(target.status, target.updated_at) || isJobBusy(target.adopt_status, target.updated_at)))
      throw new RangeError("이 장면의 소재를 찾거나 저장하는 중입니다. 끝난 뒤에 고르세요.");
    if (!target || target.status !== "done") {
      const created = await client.query(
        `insert into clip_collections (kind, topic, episode_id, scene_no, status, keywords, source_results, finished_at)
          values ('search', $1, $2, $3, 'done', $4, '{}', now()) returning id, status, adopt_status, updated_at`,
        [clip.keyword, episode.id, sceneNo, [clip.keyword]],
      );
      target = created.rows[0];
    }
    await client.query("update clip_candidates set rank = null where collection_id = $1 and rank is not null", [target.id]);
    if (clip.collectionId === target.id) {
      await client.query("update clip_candidates set rank = 1 where id = $1", [clip.id]);
      return { collectionId: target.id, adopt: !clip.blobUrl };
    }
    // 풀이나 다른 수집의 소재는 이 장면의 수집으로 옮겨 적는다(풀은 정리되면서 지워질 수 있다).
    await insertClip(client, target.id, clip, 1, clip.fetchedAt);
    if (pool) await client.query("update clip_candidates set pool_used_at = now() where id = $1 and pool_used_at is null", [clip.id]);
    return { collectionId: target.id, adopt: true };
  });
}

/** 저장이 끝난 소재로 장면을 바꾼다. 바로 장면에 넣었으면 true(대본 검토 중이면 승인할 때 들어간다). */
export async function applySwap(collectionId: number): Promise<boolean> {
  const collection = await getCollection(collectionId);
  if (!collection?.episodeId || collection.sceneNo === null) return false;
  const { episodeId, sceneNo } = collection;
  const chosen = (await listClips(collectionId)).find((clip) => clip.rank === 1 && clip.blobUrl);
  const episode = await getEpisode(episodeId);
  if (!chosen || !episode) return false;
  await transaction((client) =>
    client.query(
      `insert into episode_clips (episode_id, scene_no, clip_id) values ($1, $2, $3)
       on conflict (episode_id, scene_no) do update set clip_id = excluded.clip_id`,
      [episodeId, sceneNo, chosen.id],
    ),
  );
  const state = besidesVoice(episode);
  if (!canFillScenes(state)) return false;
  await fillSceneWithClip(state, sceneNo, chosen.id);
  return true;
}

/** 채택이 끝난(일부 실패한 것 포함) 수집의 소재를 장면에 넣는다. 넣은 장면 수. */
export async function placeAdopted(collection: ClipCollection): Promise<number> {
  if (collection.sceneNo !== null) return (await applySwap(collection.id)) ? 1 : 0;
  const episode = collection.episodeId ? await getEpisode(collection.episodeId) : null;
  return episode ? fillScenesFromPicks(episode) : 0;
}

/** 고른 소재를 저장하는 중인 장면 번호. 끝나기 전에 합성하면 예전 소재가 들어간다. */
export async function pendingSwaps(episodeId: number): Promise<number[]> {
  return [...(await sceneCollections(episodeId))]
    .filter(([, collection]) => isJobBusy(collection.adoptStatus, collection.updatedAt))
    .map(([no]) => no);
}
