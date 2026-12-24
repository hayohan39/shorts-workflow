import { RateLimitError } from "@/pipeline/clips/http";
import { expandKeywords, type CreateMessage } from "@/pipeline/clips/keywords";
import { isCollectable } from "@/pipeline/clips/license";
import { rankClips, subjectOf } from "@/pipeline/clips/relevance";
import { dedupeClips, isSelectable, selectClips, type Selection } from "@/pipeline/clips/select";
import {
  finishCollection,
  getCachedSearch,
  listSourceStates,
  recordSourceRequest,
  saveCachedSearch,
  setSourceRetryAt,
  type ClipCollection,
  type SourceResult,
} from "@/pipeline/clips/store";
import { SOURCE_LABELS, type ClipCandidate, type ClipSourceId, type SourceAdapter } from "@/pipeline/clips/types";
import { meterClaude } from "@/pipeline/usage";

// 수집 한 번: 주제 → 영어 키워드 → 소스마다 키워드별 검색(24시간 캐시) → 라이선스 재확인 → 선별 → DB.
// 소스 하나가 실패하거나 한도에 걸려도 나머지 소스로 계속한다. 이유는 소스별 결과(source_results)에 남긴다.

/** 키워드 하나에 소스별로 요청할 결과 수 */
const PER_KEYWORD = 20;
/** 응답 캐시 유효 시간(Pixabay 이용 조건: 24시간 캐시) */
export const CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export interface CollectDeps {
  adapters: SourceAdapter[];
  send: CreateMessage;
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** 새 채널의 장면 소재: 관찰 자료는 조류만, 영상은 짧은 것만 찾는다(소재 풀과 같은 조건). */
  birds?: boolean;
}

export interface SearchedSources {
  candidates: ClipCandidate[];
  /** 후보마다 소스에서 받은 시각(캐시에서 꺼냈으면 캐시 시각) */
  fetchedAt: Map<ClipCandidate, Date>;
  sourceResults: Partial<Record<ClipSourceId, SourceResult>>;
}

/** 요청마다 상태 코드를 기록하는 fetch. 기록이 실패해도 검색은 계속한다. */
export function recordingFetch(source: ClipSourceId, fetchImpl: typeof fetch): typeof fetch {
  return async (input, init) => {
    const response = await fetchImpl(input, init);
    await recordSourceRequest(source, response.status).catch((error: unknown) => {
      console.warn(`${source} 호출 기록 실패: ${error instanceof Error ? error.message : String(error)}`);
    });
    return response;
  };
}

export async function collectClips(collection: ClipCollection, deps: CollectDeps): Promise<ClipCollection> {
  // 장면 소재 바꾸기는 적은 영어 검색어를 그대로 쓴다(Claude 없음). 한국어면 다른 수집처럼 영어로 바꾼다.
  const { keywords, costUsd } =
    collection.sceneNo !== null && !/[^\x20-\x7e]/.test(collection.topic)
      ? { keywords: [collection.topic.toLowerCase()], costUsd: 0 }
      : await expandKeywords(collection.topic, meterClaude(deps.send, { kind: "clip_keywords", episodeId: collection.episodeId }));
  const { candidates, fetchedAt, sourceResults } = await searchSources(keywords, {
    ...deps,
    birds: deps.birds && collection.sceneNo !== null,
  });
  const selection = collection.sceneNo === null ? selectClips(candidates) : sceneCandidates(candidates, keywords);
  for (const clip of selection.selected) sourceResults[clip.source]!.kept += 1;
  return finishCollection(collection.id, { keywords, keywordCostUsd: costUsd, sourceResults, selection, fetchedAt });
}

/** 켜진 소스마다 검색어별로 찾는다(24시간 캐시). 모든 소스가 실패하면 이유를 모아 던진다. */
export async function searchSources(keywords: string[], deps: Omit<CollectDeps, "send">): Promise<SearchedSources> {
  const now = deps.now ?? Date.now;
  const retryAt = new Map((await listSourceStates()).map((state) => [state.source, state.retryAt]));

  const candidates: ClipCandidate[] = [];
  const fetchedAt = new Map<ClipCandidate, Date>();
  const sourceResults: Partial<Record<ClipSourceId, SourceResult>> = {};

  for (const adapter of deps.adapters) {
    const result: SourceResult = { found: 0, kept: 0 };
    sourceResults[adapter.id] = result;
    const availability = adapter.availability();
    if (!availability.ok) {
      result.error = availability.reason;
      continue;
    }
    const waitUntil = retryAt.get(adapter.id);
    if (waitUntil && waitUntil.getTime() > now()) {
      result.error = `요청 한도 대기 중(${waitUntil.toISOString()} 이후 다시 시도)`;
      continue;
    }

    const errors: string[] = [];
    const fetchImpl = recordingFetch(adapter.id, deps.fetchImpl ?? fetch);
    // 관찰 자료는 종 이름으로 찾는다. 행동·배경 낱말이 섞이면 결과가 없다.
    const queries = deps.birds && adapter.id === "inaturalist" ? [...new Set(keywords.map((k) => subjectOf(k) || k))] : keywords;
    for (const keyword of queries) {
      try {
        const cacheKey = deps.birds ? `${keyword}#aves` : keyword;
        let found = await getCachedSearch(adapter.id, cacheKey, CACHE_MAX_AGE_MS);
        if (!found) {
          const clips = await adapter.search(keyword, { limit: PER_KEYWORD, fetchImpl, ...(deps.birds && { iconicTaxa: "Aves" }) });
          found = { clips, fetchedAt: await saveCachedSearch(adapter.id, cacheKey, clips) };
        }
        // 쓸 수 있는 라이선스만 남긴다(어댑터가 이미 거르지만 캐시·소스 변경에 대비해 한 번 더). CC BY-SA 도 여기서 뺀다.
        const allowed = found.clips.filter(isCollectable);
        for (const clip of allowed) fetchedAt.set(clip, found.fetchedAt);
        candidates.push(...allowed);
        result.found += allowed.length;
      } catch (error) {
        if (error instanceof RateLimitError) {
          await setSourceRetryAt(adapter.id, error.retryAt);
          errors.push(error.message);
          break;
        }
        errors.push(`"${keyword}": ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (errors.length) result.error = errors.join(" / ");
  }

  // 모든 소스가 실패했으면 "결과 없음" 이 아니라 실패로 남긴다(키·네트워크 문제를 화면에서 바로 알 수 있게).
  const failures = Object.entries(sourceResults).filter(([, result]) => result.error && result.found === 0);
  if (candidates.length === 0 && failures.length === deps.adapters.length) {
    throw new Error(failures.map(([id, result]) => `${SOURCE_LABELS[id as ClipSourceId]}: ${result.error}`).join("\n"));
  }

  return { candidates, fetchedAt, sourceResults };
}

/** 장면 하나에 쓸 후보: 미리 고르지 않고 쓸 수 있고 검색어와 맞는 것만 남긴다. */
export function sceneCandidates(candidates: ClipCandidate[], queries: string[]): Selection {
  const usable = rankClips(dedupeClips(candidates.filter(isSelectable)), queries);
  const shortfall = usable.length ? null : `"${queries[0]}" 에 맞는 쓸 만한 소재를 찾지 못했습니다. 다른 검색어로 찾아 보세요.`;
  return { selected: [], alternates: usable, totalSec: 0, shortfall };
}
