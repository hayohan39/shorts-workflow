import { fetchSource, RateLimitError, skipOnError } from "../http";
import { classifyCreativeCommons, isCommercialUse, isPublicDomainCredit } from "../license";
import { SOURCE_LABELS, type ClipCandidate, type SearchOptions, type SourceAdapter } from "../types";
import { isVideoUrl, videoSeconds, VIDEO_MAX_BYTES } from "./video-file";

type Source = "nps" | "gbif" | "europeana";
type Env = Record<string, string | undefined>;

function availability(key: string | undefined, name: string): SourceAdapter["availability"] {
  return () => key ? { ok: true } : { ok: false, reason: `GitHub Secret ${name}가 없습니다.` };
}

// 키가 포함된 요청의 URL과 오류 본문은 로그나 DB에 남기지 않는다.
async function search<T>(
  source: Source, url: string, options: SearchOptions, headers?: Record<string, string>,
): Promise<T> {
  let status: number | undefined;
  try {
    const response = await fetchSource(url, {
      source, fetchImpl: options.fetchImpl, headers, redirect: "error", timeoutMs: 12_000,
    });
    if (response.ok) return await response.json();
    status = response.status;
    await response.body?.cancel();
  } catch (error) {
    if (error instanceof RateLimitError) throw error;
  }
  throw new Error(`${SOURCE_LABELS[source]} 검색 실패${status ? ` (HTTP ${status})` : ""}`);
}

interface NpsVideo {
  id: string;
  title: string;
  credit?: string;
  durationMs: number;
  isBRoll?: boolean;
  versions?: { fileType: string; widthPixels: number; heightPixels: number; url: string; fileSizeKb?: number }[];
}

export function createNpsAdapter(env: Env): SourceAdapter {
  const key = env.NPS_API_KEY?.trim();
  return {
    id: "nps", label: SOURCE_LABELS.nps, availability: availability(key, "NPS_API_KEY"),
    async search(keyword, options) {
      if (!key) return [];
      const params = new URLSearchParams({
        q: keyword, limit: String(options.limit), start: String(((options.page ?? 1) - 1) * options.limit),
      });
      const { data } = await search<{ data: NpsVideo[] }>(
        "nps", `https://developer.nps.gov/api/v1/multimedia/videos?${params}`, options, { "X-Api-Key": key },
      );
      const clips: ClipCandidate[] = [];
      for (const row of data) {
        // 공원명·직원 이름만으로는 저작권을 판단할 수 없다.
        if (!row.title || !row.id || !isPublicDomainCredit(row.credit) || !(row.durationMs >= 3000)) continue;
        const versions = (row.versions ?? []).filter(v => v.fileType === "video/mp4" &&
          v.widthPixels > 0 && v.heightPixels > 0 && (v.fileSizeKb ?? 0) <= VIDEO_MAX_BYTES / 1024 &&
          isVideoUrl(v.url) && new URL(v.url).hostname === "www.nps.gov")
          .sort((a, b) => a.heightPixels - b.heightPixels);
        const file = versions.find(v => v.heightPixels >= 1080) ?? versions.at(-1);
        if (!file) continue;
        clips.push({
          source: "nps", media: "video", sourceId: row.id, keyword, title: row.title,
          pageUrl: `https://www.nps.gov/media/video/view.htm?id=${encodeURIComponent(row.id)}`,
          thumbnailUrl: null, previewUrl: versions[0].url, downloadUrl: file.url,
          width: file.widthPixels, height: file.heightPixels, durationSec: Math.round(row.durationMs / 100) / 10,
          author: row.credit, authorUrl: null,
          license: { code: "pd", name: "Public Domain", url: null, raw: { credit: row.credit, isBRoll: row.isBRoll } },
        });
      }
      return clips.sort((a, b) => Number(Boolean(b.license.raw.isBRoll)) - Number(Boolean(a.license.raw.isBRoll)));
    },
  };
}

interface OpenVideo {
  id: string;
  title: string;
  author?: string;
  page: string;
  file?: string;
  license?: string;
  birdClass?: string;
}

// 두 검색 API 모두 원본 파일을 외부에 두며 재생 시간을 보장하지 않는다.
// 권리·중복·파일 주소를 먼저 검사한 뒤 검색어별 최대 4개만 확인한다.
async function playable(
  source: "gbif" | "europeana", rows: OpenVideo[], keyword: string, options: SearchOptions,
): Promise<ClipCandidate[]> {
  const clips: ClipCandidate[] = [];
  const checked = new Set<string>();
  for (const row of rows) {
    if (checked.size >= Math.min(options.limit, 4)) break;
    const url = row.file;
    if (!row.title || !row.id || !url || !isVideoUrl(url) || checked.has(url) ||
        options.known?.has(`${source}:${row.id}`) || !row.license) continue;
    const license = classifyCreativeCommons({ url: row.license }, { license: row.license, class: row.birdClass });
    if (!license || !isCommercialUse({ source, license }) || (license.code === "cc-by" && !row.author?.trim())) continue;
    checked.add(url);
    const seconds = await skipOnError(() => videoSeconds(url, source, options));
    if (!seconds || seconds < 3) continue;
    clips.push({
      source, sourceId: row.id, keyword, media: "video", title: row.title, pageUrl: row.page,
      author: row.author ?? null, authorUrl: null, downloadUrl: url, previewUrl: url, thumbnailUrl: null,
      width: null, height: null, durationSec: seconds, license,
    });
  }
  return clips;
}

interface Occurrence {
  key: number;
  class?: string;
  scientificName?: string;
  vernacularName?: string;
  media?: { type: string; identifier?: string; license?: string; creator?: string; rightsHolder?: string; title?: string }[];
}

export function createGbifAdapter(): SourceAdapter {
  return {
    id: "gbif", label: SOURCE_LABELS.gbif, availability: () => ({ ok: true }),
    async search(keyword, options) {
      const birds = options.iconicTaxa === "Aves";
      const params = new URLSearchParams({
        q: keyword, mediaType: "MovingImage", limit: String(options.limit),
        offset: String(((options.page ?? 1) - 1) * options.limit), ...(birds && { taxonKey: "212" }),
      });
      const { results } = await search<{ results: Occurrence[] }>(
        "gbif", `https://api.gbif.org/v1/occurrence/search?${params}`, options,
      );
      const rows: OpenVideo[] = [];
      for (const record of results) {
        if (!record.key || (birds && record.class !== "Aves")) continue;
        for (const media of record.media ?? []) {
          if (media.type !== "MovingImage" || !media.identifier) continue;
          rows.push({
            id: `${record.key}:${media.identifier}`, page: `https://www.gbif.org/occurrence/${record.key}`,
            title: [record.vernacularName, record.scientificName, media.title].filter(Boolean).join(" · "),
            author: media.creator || media.rightsHolder, file: media.identifier, license: media.license, birdClass: record.class,
          });
        }
      }
      return playable("gbif", rows, keyword, options);
    },
  };
}

interface EuropeanaItem {
  id: string;
  type: string;
  title?: string[];
  dcCreator?: string[];
  edmIsShownBy?: string[];
  rights?: string[];
}

export function createEuropeanaAdapter(env: Env): SourceAdapter {
  const key = env.EUROPEANA_API_KEY?.trim();
  return {
    id: "europeana", label: SOURCE_LABELS.europeana, availability: availability(key, "EUROPEANA_API_KEY"),
    async search(keyword, options) {
      if (!key) return [];
      const params = new URLSearchParams({
        query: keyword, qf: "TYPE:VIDEO", reusability: "open", media: "true", profile: "rich",
        rows: String(options.limit), start: String(1 + ((options.page ?? 1) - 1) * options.limit),
      });
      const body = await search<{ success: boolean; items?: EuropeanaItem[] }>(
        "europeana", `https://api.europeana.eu/record/v2/search.json?${params}`, options, { "X-Api-Key": key },
      );
      if (!body.success) throw new Error("Europeana 검색 실패");
      const rows: OpenVideo[] = [];
      for (const item of body.items ?? []) {
        if (item.type !== "VIDEO" || !item.id?.startsWith("/") || item.rights?.length !== 1) continue;
        rows.push({
          id: item.id, page: `https://www.europeana.eu/item${item.id}`, title: item.title?.[0] ?? "",
          author: item.dcCreator?.join(", "), file: item.edmIsShownBy?.find(isVideoUrl), license: item.rights[0],
        });
      }
      return playable("europeana", rows, keyword, options);
    },
  };
}
