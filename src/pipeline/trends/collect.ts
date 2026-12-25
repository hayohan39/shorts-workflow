import { query } from "@/lib/db";
import { kstDayKey } from "@/lib/format";
import { redact } from "@/lib/health";
import { listChannels, type Channel } from "@/pipeline/channels";
import { fetchTrends } from "@/pipeline/providers/google-trends";
import { fetchChanges, fetchVolumes, naverKeyword, readAdKeys, readTrendKeys } from "@/pipeline/providers/naver";
import { getAccessToken, readYoutubeCredentials } from "@/pipeline/providers/youtube";
import { fetchPopularShorts } from "@/pipeline/providers/youtube-stats";
import type { TrendSource } from "@/pipeline/trends/store";

// 트렌드 수집(trends.yml, 4시간마다). 모두 무료이고 AI 를 쓰지 않는다.
//   구글 급상승 검색어: 몇 시간이면 바뀌므로 매번. 나머지(유튜브 인기 쇼츠·네이버 검색량·네이버 검색 추이)는 하루 한 번.
// 소스 하나가 실패하거나 키가 없어도 나머지는 계속하고, 이유를 trend_sources 에 남긴다.

const DAY_MS = 86_400_000;
/** 최근 이만큼 안에 올라온 쇼츠에서 찾는다 */
const VIDEO_DAYS = 14;
const VIDEOS_PER_CHANNEL = 15;
/** 유튜브 정책: 저장한 남의 영상 정보는 30일 안에 다시 확인하거나 지운다 */
const VIDEO_KEEP_DAYS = 30;
const RELATED_PER_CHANNEL = 20;

export interface TrendDeps {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  now?: Date;
  /** 오늘 이미 모은 소스도 다시 모은다("지금 수집") */
  force?: boolean;
}

export interface SourceResult {
  source: TrendSource;
  count: number;
  note: string | null;
}

export async function collectTrends(deps: TrendDeps = {}): Promise<SourceResult[]> {
  const now = deps.now ?? new Date();
  const env = deps.env ?? process.env;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const day = kstDayKey(now);
  const all = await listChannels();
  const channels = all.filter((channel) => channel.trendKeywords.length);
  const collected = new Map(
    (await query<{ source: TrendSource; collected_at: Date | null }>("select source, collected_at from trend_sources")).map((row) => [row.source, row.collected_at]),
  );

  const jobs: [TrendSource, () => Promise<number>][] = [
    ["google", () => collectGoogle(day, now, fetchImpl)],
    ["youtube", () => collectYoutube(all, channels, now, env, fetchImpl)],
    ["naver_volume", () => collectVolumes(channels, day, env, fetchImpl)],
    ["naver_trend", () => collectChanges(channels, day, env, fetchImpl)],
  ];
  const results: SourceResult[] = [];
  for (const [source, collect] of jobs) {
    const last = collected.get(source);
    if (source !== "google" && !deps.force && last && kstDayKey(last) === day) continue;
    let count = 0;
    let note: string | null = null;
    try {
      count = await collect();
    } catch (error) {
      note = redact(error instanceof Error ? error.message : String(error)).slice(0, 500);
    }
    await query(
      `insert into trend_sources (source, collected_at, note) values ($1, $2, $3)
       on conflict (source) do update set collected_at = coalesce(excluded.collected_at, trend_sources.collected_at), note = excluded.note`,
      [source, note ? null : now, note],
    );
    results.push({ source, count, note });
  }
  return results;
}

async function collectGoogle(day: string, now: Date, fetchImpl: typeof fetch): Promise<number> {
  const trends = await fetchTrends(fetchImpl);
  for (const trend of trends)
    await query(
      `insert into trend_searches (day, keyword, traffic, news_title, news_url, first_seen, last_seen) values ($1, $2, $3, $4, $5, $6, $6)
       on conflict (day, keyword) do update set traffic = greatest(trend_searches.traffic, excluded.traffic),
         news_title = coalesce(excluded.news_title, trend_searches.news_title), news_url = coalesce(excluded.news_url, trend_searches.news_url),
         last_seen = excluded.last_seen`,
      [day, trend.keyword, trend.traffic, trend.newsTitle, trend.newsUrl, now],
    );
  return trends.length;
}

/** 공개 영상 검색이라 어느 채널의 토큰이든 된다. 업로드에 쓰는 토큰 중 처음 되는 것을 쓴다. */
async function anyToken(channels: Channel[], env: Record<string, string | undefined>, fetchImpl: typeof fetch): Promise<string> {
  let reason: unknown = new Error("유튜브 채널 ID 가 있는 채널이 없습니다.");
  for (const channel of channels.filter((item) => item.youtubeChannelId)) {
    try {
      return await getAccessToken(readYoutubeCredentials(channel, env), fetchImpl);
    } catch (error) {
      reason = error;
    }
  }
  throw reason;
}

async function collectYoutube(all: Channel[], channels: Channel[], now: Date, env: Record<string, string | undefined>, fetchImpl: typeof fetch): Promise<number> {
  await query("delete from trend_videos where fetched_at < $1::timestamptz - make_interval(days => $2)", [now, VIDEO_KEEP_DAYS]);
  if (!channels.length) return 0;
  const token = await anyToken(all, env, fetchImpl);
  let count = 0;
  for (const channel of channels) {
    const shorts = await fetchPopularShorts(token, channel.trendKeywords, new Date(now.getTime() - VIDEO_DAYS * DAY_MS), fetchImpl);
    for (const short of shorts.slice(0, VIDEOS_PER_CHANNEL)) {
      await query(
        `insert into trend_videos (channel, video_id, title, views, published_at, fetched_at) values ($1, $2, $3, $4, $5, $6)
         on conflict (channel, video_id) do update set title = excluded.title, views = excluded.views, fetched_at = excluded.fetched_at`,
        [channel.slug, short.videoId, short.title, short.views, short.publishedAt, now],
      );
      count++;
    }
  }
  return count;
}

const SETUP = "→ docs/apis.md \"트렌드 키 만들기\"";

async function collectVolumes(channels: Channel[], day: string, env: Record<string, string | undefined>, fetchImpl: typeof fetch): Promise<number> {
  const keys = readAdKeys(env);
  if (!keys) throw new Error(`네이버 검색광고 키가 없습니다 ${SETUP}`);
  let count = 0;
  for (const channel of channels) {
    const watched = new Map(channel.trendKeywords.map((keyword) => [naverKeyword(keyword), keyword]));
    const volumes = await fetchVolumes(keys, channel.trendKeywords, fetchImpl);
    const related = volumes.filter((item) => !watched.has(item.keyword)).sort((a, b) => b.monthlySearches - a.monthlySearches);
    for (const item of [...volumes.filter((volume) => watched.has(volume.keyword)), ...related.slice(0, RELATED_PER_CHANNEL)]) {
      const name = watched.get(item.keyword);
      await query(
        `insert into keyword_stats (channel, day, keyword, watched, monthly_searches) values ($1, $2, $3, $4, $5)
         on conflict (channel, day, keyword) do update set watched = excluded.watched, monthly_searches = excluded.monthly_searches`,
        [channel.slug, day, name ?? item.keyword, name !== undefined, item.monthlySearches],
      );
      count++;
    }
  }
  return count;
}

async function collectChanges(channels: Channel[], day: string, env: Record<string, string | undefined>, fetchImpl: typeof fetch): Promise<number> {
  const keys = readTrendKeys(env);
  if (!keys) throw new Error(`네이버 검색어 트렌드 키가 없습니다 ${SETUP}`);
  let count = 0;
  for (const channel of channels) {
    for (const [keyword, change] of await fetchChanges(keys, channel.trendKeywords, day, fetchImpl)) {
      await query(
        `insert into keyword_stats (channel, day, keyword, watched, change_pct) values ($1, $2, $3, true, $4)
         on conflict (channel, day, keyword) do update set change_pct = excluded.change_pct`,
        [channel.slug, day, keyword, change],
      );
      count++;
    }
  }
  return count;
}
