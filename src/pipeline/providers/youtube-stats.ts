import { errorReason } from "@/pipeline/providers/youtube";

// 유튜브 성과 조회(무료). 조회·좋아요·댓글 수는 Data API, 시청 지속률은 Analytics API, 댓글 글은 Data API + API 키.
// 댓글 목록은 로그인 토큰으로 읽으려면 댓글을 고치고 지우는 권한(youtube.force-ssl)까지 필요해서, 공개 댓글만 읽는 API 키를 쓴다.

const DATA_API = "https://www.googleapis.com/youtube/v3";
const ANALYTICS_URL = "https://youtubeanalytics.googleapis.com/v2/reports";
/** videos.list 한 번에 물을 수 있는 영상 수 */
const BATCH = 50;
export const COMMENTS_PER_VIDEO = 20;

export interface VideoCounts {
  views: number;
  likes: number;
  comments: number;
}

export interface WatchStats {
  engagedViews: number;
  avgViewSeconds: number;
  avgViewPct: number;
  subscribersGained: number;
}

export interface VideoComment {
  id: string;
  text: string;
  likes: number;
  publishedAt: Date;
}

async function getJson<T>(label: string, url: string, headers: Record<string, string>, fetchImpl: typeof fetch): Promise<T> {
  const response = await fetchImpl(url, { headers });
  if (!response.ok) throw new Error(`${label} 조회 실패 (HTTP ${response.status}) ${await errorReason(response)}`);
  return (await response.json()) as T;
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

function batches(ids: string[]): string[][] {
  return Array.from({ length: Math.ceil(ids.length / BATCH) }, (_, index) => ids.slice(index * BATCH, (index + 1) * BATCH));
}

/** 영상별 누적 조회·좋아요·댓글 수. 지운 영상은 빠진다. */
export async function fetchVideoCounts(token: string, videoIds: string[], fetchImpl: typeof fetch = fetch): Promise<Map<string, VideoCounts>> {
  const counts = new Map<string, VideoCounts>();
  for (const ids of batches(videoIds)) {
    const { items = [] } = await getJson<{ items?: { id: string; statistics?: Record<string, string> }[] }>(
      "영상 통계",
      `${DATA_API}/videos?part=statistics&id=${ids.join(",")}`,
      bearer(token),
      fetchImpl,
    );
    // 좋아요·댓글을 숨긴 영상은 그 값이 오지 않는다.
    for (const { id, statistics = {} } of items)
      counts.set(id, {
        views: Number(statistics.viewCount ?? 0),
        likes: Number(statistics.likeCount ?? 0),
        comments: Number(statistics.commentCount ?? 0),
      });
  }
  return counts;
}

/** 이 토큰의 채널 구독자·전체 조회수. 구독자를 숨겼으면 null. */
export async function fetchChannelCounts(token: string, fetchImpl: typeof fetch = fetch): Promise<{ subscribers: number | null; views: number }> {
  const { items } = await getJson<{ items?: { statistics?: { subscriberCount?: string; viewCount?: string; hiddenSubscriberCount?: boolean } }[] }>(
    "채널 통계",
    `${DATA_API}/channels?part=statistics&mine=true`,
    bearer(token),
    fetchImpl,
  );
  const statistics = items?.[0]?.statistics ?? {};
  return {
    subscribers: statistics.hiddenSubscriberCount || !statistics.subscriberCount ? null : Number(statistics.subscriberCount),
    views: Number(statistics.viewCount ?? 0),
  };
}

/** 영상별 시청 지속률 등(공개 뒤 전체 기간). 집계 전인 영상은 빠진다. */
export async function fetchWatchStats(
  token: string,
  videoIds: string[],
  range: { from: string; to: string },
  fetchImpl: typeof fetch = fetch,
): Promise<Map<string, WatchStats>> {
  const stats = new Map<string, WatchStats>();
  for (const ids of batches(videoIds)) {
    const params = new URLSearchParams({
      ids: "channel==MINE",
      startDate: range.from,
      endDate: range.to,
      dimensions: "video",
      metrics: "views,engagedViews,averageViewDuration,averageViewPercentage,subscribersGained",
      filters: `video==${ids.join(",")}`,
      sort: "-views",
      maxResults: String(BATCH),
    });
    const body = await getJson<{ columnHeaders?: { name: string }[]; rows?: (string | number)[][] }>(
      "시청 지속률",
      `${ANALYTICS_URL}?${params}`,
      bearer(token),
      fetchImpl,
    );
    const column = (name: string) => (body.columnHeaders ?? []).findIndex((header) => header.name === name);
    for (const row of body.rows ?? [])
      stats.set(String(row[column("video")]), {
        engagedViews: Number(row[column("engagedViews")]),
        avgViewSeconds: Number(row[column("averageViewDuration")]),
        avgViewPct: Number(row[column("averageViewPercentage")]),
        subscribersGained: Number(row[column("subscribersGained")]),
      });
  }
  return stats;
}

/** 공개 댓글(관련성 순, 답글 제외). */
export async function fetchComments(apiKey: string, videoId: string, fetchImpl: typeof fetch = fetch): Promise<VideoComment[]> {
  const params = new URLSearchParams({
    part: "snippet",
    videoId,
    order: "relevance",
    textFormat: "plainText",
    maxResults: String(COMMENTS_PER_VIDEO),
  });
  // 키는 주소가 아니라 헤더로 보낸다(오류·로그에 남지 않게).
  const { items = [] } = await getJson<{
    items?: { id: string; snippet: { topLevelComment: { snippet: { textDisplay: string; likeCount: number; publishedAt: string } } } }[];
  }>("댓글", `${DATA_API}/commentThreads?${params}`, { "x-goog-api-key": apiKey }, fetchImpl);
  return items.map(({ id, snippet: { topLevelComment } }) => ({
    id,
    text: topLevelComment.snippet.textDisplay,
    likes: topLevelComment.snippet.likeCount,
    publishedAt: new Date(topLevelComment.snippet.publishedAt),
  }));
}
