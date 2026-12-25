import { query, transaction } from "@/lib/db";
import { redact } from "@/lib/health";
import { adoptClips, type AdoptDeps } from "@/pipeline/clips/adopt";
import { sceneCandidates, searchSources } from "@/pipeline/clips/collect";
import type { CreateMessage } from "@/pipeline/clips/keywords";
import { channelClips } from "@/pipeline/clips/picks";
import { rankClips, shortlist } from "@/pipeline/clips/relevance";
import { LOOK_LIMIT, pickByLooking, planSceneQueries } from "@/pipeline/clips/scene-search";
import { finishAdopt, finishCollection, isJobBusy, listClips, type JobStatus, type StoredClip } from "@/pipeline/clips/store";
import { applySwap, canSwapScenes, clipKey } from "@/pipeline/clips/swap";
import type { SourceAdapter } from "@/pipeline/clips/types";
import { getEpisode, type Episode } from "@/pipeline/episodes";
import type { Scene } from "@/pipeline/script/schema";
import { latestScript } from "@/pipeline/scripts";
import { meterClaude } from "@/pipeline/usage";

// 편집형 쇼츠: 주제와 대본은 두고 모든 장면의 소재를 새로 찾아 넣는다(Actions 단계 clips-reset, 대상은 에피소드).
//   1) requestSceneReset: 장면마다 수집(clip_collections.scene_no)을 만든다. 찾기와 저장을 한 번에 하므로 둘 다 대기로 적는다
//      → 그동안 합성을 막고(pendingSwaps) 화면은 장면마다 진행·실패를 보인다. 새 표는 없다.
//   2) runSceneReset: 내레이션으로 검색어를 만들고(Claude) → 장면마다 찾아서 → 사진을 보고 고르고(Claude) → 저장 → 장면 교체(applySwap).
//      지금 쓰는 소재, 앞 장면에 고른 소재, 채널의 다른 쇼츠에서 쓴 소재는 빼고 찾는다. 저장하지 못하면 다음 것을 쓴다.
// 한 장면이 실패해도 나머지는 계속하고, 실패한 장면은 쓰던 소재를 그대로 둔다.

/** 모든 장면(only 를 주면 그 장면만)의 소재 새로 찾기를 대기열에 넣는다. 넣은 장면 번호를 돌려준다. 할 수 없으면 RangeError. */
export async function requestSceneReset(episode: Episode, only?: number[]): Promise<number[]> {
  if (!canSwapScenes(episode)) throw new RangeError("대본이 나온 뒤, 영상을 승인하기 전, 진행 중인 단계가 없을 때 바꿀 수 있습니다.");
  const script = await latestScript(episode.id);
  const sceneNos = (script?.scenes ?? []).map((scene) => scene.no).filter((no) => !only || only.includes(no));
  if (!sceneNos.length) throw new RangeError("장면이 없습니다.");
  await transaction(async (client) => {
    // 두 번 누르면 차례로 처리한다(두 번째는 아래에서 거절).
    await client.query("select id from episodes where id = $1 for update", [episode.id]);
    const { rows } = await client.query<{ scene_no: number; status: JobStatus; adopt_status: JobStatus | null; updated_at: Date }>(
      "select scene_no, status, adopt_status, updated_at from clip_collections where episode_id = $1 and scene_no is not null",
      [episode.id],
    );
    const busy = rows.filter((row) => isJobBusy(row.status, row.updated_at) || isJobBusy(row.adopt_status, row.updated_at));
    if (busy.length) {
      const nos = [...new Set(busy.map((row) => row.scene_no))].sort((a, b) => a - b);
      throw new RangeError(`장면 ${nos.join("·")}의 소재를 찾거나 저장하는 중입니다. 끝난 뒤에 누르세요.`);
    }
    await client.query(
      `insert into clip_collections (kind, topic, episode_id, scene_no, status, adopt_status)
        select 'search', '장면 ' || no || ' 새로 찾기', $1, no, 'queued', 'queued' from unnest($2::int[]) as no`,
      [episode.id, sceneNos],
    );
  });
  return sceneNos;
}

/** 대기·실행 중인 새로 찾기를 실패로 적는다(sceneNo 를 주면 그 장면만). */
export async function failSceneReset(episodeId: number, message: string, sceneNo: number | null = null): Promise<void> {
  await query(
    `update clip_collections
        set adopt_status = 'failed', adopt_error = $2, updated_at = now(), finished_at = coalesce(finished_at, now()),
            status = case when status in ('queued', 'running') then 'failed' else status end
      where episode_id = $1 and scene_no is not null and ($3::int is null or scene_no = $3)
        and adopt_status in ('queued', 'running')`,
    [episodeId, redact(message).slice(0, 2000), sceneNo],
  );
}

export interface ResetDeps {
  adapters: SourceAdapter[];
  send: CreateMessage;
  adopt: AdoptDeps;
  fetchImpl?: typeof fetch;
}

export interface ResetResult {
  sceneNo: number;
  title?: string;
  error?: string;
}

/** 대기 중인 새로 찾기를 실행한다. 대기 중인 장면이 없으면 빈 배열. */
export async function runSceneReset(episodeId: number, runUrl: string | null, deps: ResetDeps): Promise<ResetResult[]> {
  const waiting = await query<{ id: number; scene_no: number }>(
    `update clip_collections set status = 'running', adopt_status = 'running', run_url = $2, adopt_run_url = $2, updated_at = now()
      where episode_id = $1 and scene_no is not null and status = 'queued' and adopt_status = 'queued' returning id, scene_no`,
    [episodeId, runUrl],
  );
  if (!waiting.length) return [];
  const episode = await getEpisode(episodeId);
  const script = await latestScript(episodeId);
  if (!episode || !script) throw new Error(`쇼츠 #${episodeId} 의 대본이 없습니다.`);

  const send = meterClaude(deps.send, { kind: "clip_keywords", episodeId });
  const ids = new Map(waiting.map((row) => [row.scene_no, row.id]));
  const scenes = script.scenes.filter((scene) => ids.has(scene.no));
  const plan = await planSceneQueries(episode.topic, scenes, script.research, send);
  // 지금 쓰는 소재와 채널의 다른 쇼츠에서 쓴 소재는 고르지 않는다. 다른 쇼츠도 함께 찾는 중일 수 있어 장면마다 다시 본다.
  const used = new Set<string>();
  const results: ResetResult[] = [];
  for (const scene of scenes) {
    try {
      for (const clip of await channelClips(episode.channel)) used.add(clipKey(clip));
      const chosen = await refindScene(episode, ids.get(scene.no)!, scene, plan.get(scene.no)!, used, { ...deps, send });
      used.add(clipKey(chosen));
      results.push({ sceneNo: scene.no, title: chosen.title });
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      await failSceneReset(episodeId, text, scene.no);
      results.push({ sceneNo: scene.no, error: text });
    }
  }
  return results;
}

async function refindScene(
  episode: Episode,
  collectionId: number,
  scene: Scene,
  queries: string[],
  used: ReadonlySet<string>,
  deps: ResetDeps,
): Promise<StoredClip> {
  await stopIfClosed(episode.id);
  const searched = await searchSources(queries, { adapters: deps.adapters, fetchImpl: deps.fetchImpl, birds: episode.channel === "saesae" });
  const selection = sceneCandidates(searched.candidates, queries);
  // 후보는 남겨 둔다. 고른 것이 마음에 안 들면 화면에서 바로 바꿀 수 있다.
  await finishCollection(collectionId, {
    keywords: queries,
    keywordCostUsd: null,
    sourceResults: searched.sourceResults,
    selection,
    fetchedAt: searched.fetchedAt,
  });
  await query("update clip_collections set topic = $2 where id = $1", [collectionId, queries[0]]);
  const candidates = (await listClips(collectionId)).filter((clip) => !used.has(clipKey(clip)));
  if (!candidates.length) throw new Error(selection.shortfall ?? `"${queries[0]}" 로 찾은 소재가 이미 쓴 것뿐입니다. 다른 검색어로 찾아 보세요.`);

  const shown = shortlist(rankClips(candidates, queries), queries, LOOK_LIMIT);
  const order = await pickByLooking(scene, queries, shown, deps);
  if (!order.length)
    throw new Error(`"${queries[0]}" 로 찾은 소재 중 앞의 ${shown.length}개를 봤지만 내레이션에 맞는 것이 없습니다. 후보나 다른 검색어로 직접 바꿔 주세요.`);

  // 저장되는 첫 번째를 쓴다. 새 위치 탐지는 구도에만 쓴다(뚜렷한 펭귄도 자주 놓쳐서 고르는 기준이 못 된다).
  const failures: string[] = [];
  let chosen: StoredClip | undefined;
  for (const { id } of order) {
    await rankOnly(collectionId, id);
    try {
      await adoptClips(collectionId, deps.adopt);
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error));
      continue;
    }
    chosen = (await listClips(collectionId)).find((clip) => clip.id === id && clip.blobUrl);
    if (chosen) break;
  }
  if (!chosen) throw new Error(failures.join("\n") || "고른 소재를 저장하지 못했습니다.");

  await stopIfClosed(episode.id);
  await applySwap(collectionId);
  await finishAdopt(collectionId);
  return chosen;
}

/** 찾는 사이에 대본을 반려했거나 영상을 승인했으면 장면을 바꾸지 않는다. */
async function stopIfClosed(episodeId: number): Promise<void> {
  const episode = await getEpisode(episodeId);
  if (!episode || !canSwapScenes(episode)) throw new Error("대본을 다시 만들거나 영상을 승인해 새로 찾기를 멈췄습니다.");
}

/** 이 장면에 쓸 소재 하나만 고른 것으로 적는다(채택·교체가 rank = 1 을 본다). */
async function rankOnly(collectionId: number, clipId: number): Promise<void> {
  await query("update clip_candidates set rank = case when id = $2 then 1 end where collection_id = $1 and (id = $2 or rank is not null)", [
    collectionId,
    clipId,
  ]);
}
