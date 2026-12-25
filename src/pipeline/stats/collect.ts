import { query } from "@/lib/db";
import { kstDayKey } from "@/lib/format";
import { redact } from "@/lib/health";
import { channelLabel, listChannels, type Channel } from "@/pipeline/channels";
import { checkChannel, getAccessToken, readYoutubeCredentials } from "@/pipeline/providers/youtube";
import { fetchChannelCounts, fetchComments, fetchVideoCounts, fetchWatchStats, type WatchStats } from "@/pipeline/providers/youtube-stats";

// 유튜브 성과 수집: 올린 쇼츠마다 그날까지의 누적 조회·좋아요·댓글·시청 지속률을 하루 한 줄 남긴다(pipeline.yml 매일 실행).
// 조회수가 기본이고 나머지는 덤이다: 시청 지속률이나 댓글을 못 가져와도 조회수는 남기고, 이유를 채널에 적어 화면에 보인다.

/** 유튜브 정책: 저장한 댓글은 30일 안에 다시 확인하거나 지운다. */
const COMMENT_KEEP_DAYS = 30;

export interface CollectResult {
  channel: string;
  videos: number;
  note: string | null;
}

interface PublishedVideo {
  episodeId: number;
  videoId: string;
  publishedAt: Date;
}

/** 이미 공개된 쇼츠(예약 공개 전인 것은 뺀다). */
async function publishedVideos(channel: string, now: Date): Promise<PublishedVideo[]> {
  return query<PublishedVideo>(
    `select e.id as "episodeId", e.youtube_video_id as "videoId", max(u.published_at) as "publishedAt"
       from episodes e join uploads u on u.episode_id = e.id
      where e.channel = $1 and e.youtube_video_id is not null
      group by e.id having max(u.published_at) <= $2 order by e.id`,
    [channel, now],
  );
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export interface CollectDeps {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  now?: Date;
}

/** 채널마다 수집한다. 한 채널이 실패해도 다른 채널은 계속한다. */
export async function collectStats(deps: CollectDeps = {}): Promise<CollectResult[]> {
  const now = deps.now ?? new Date();
  const results: CollectResult[] = [];
  for (const channel of (await listChannels()).filter((item) => item.youtubeChannelId)) {
    const videos = await publishedVideos(channel.slug, now);
    if (!videos.length) continue;
    let saved = 0;
    const notes: string[] = [];
    try {
      saved = await collectChannel(channel, videos, notes, now, deps);
    } catch (error) {
      notes.unshift(messageOf(error));
    }
    const note = notes.length ? redact(notes.join("\n")).slice(0, 1000) : null;
    await query("update channels set stats_at = case when $2 then $3 else stats_at end, stats_note = $4 where slug = $1", [
      channel.slug,
      saved > 0,
      now,
      note,
    ]);
    results.push({ channel: channelLabel(channel), videos: saved, note });
  }
  await query("delete from video_comments where fetched_at < $1::timestamptz - make_interval(days => $2)", [now, COMMENT_KEEP_DAYS]);
  return results;
}

async function collectChannel(channel: Channel, videos: PublishedVideo[], notes: string[], now: Date, deps: CollectDeps): Promise<number> {
  const env = deps.env ?? process.env;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const credentials = readYoutubeCredentials(channel, env);
  const token = await getAccessToken(credentials, fetchImpl);
  await checkChannel(credentials, token, fetchImpl);

  const day = kstDayKey(now);
  const ids = videos.map((video) => video.videoId);
  const [counts, total] = await Promise.all([fetchVideoCounts(token, ids, fetchImpl), fetchChannelCounts(token, fetchImpl)]);
  let watch = new Map<string, WatchStats>();
  try {
    const from = kstDayKey(new Date(Math.min(...videos.map((video) => video.publishedAt.getTime()))));
    watch = await fetchWatchStats(token, ids, { from, to: day }, fetchImpl);
  } catch (error) {
    notes.push(`${messageOf(error)} → docs/youtube-setup.md "성과 수집"`);
  }

  await query(
    `insert into channel_stats (channel, day, subscribers, views) values ($1, $2, $3, $4)
     on conflict (channel, day) do update set subscribers = excluded.subscribers, views = excluded.views`,
    [channel.slug, day, total.subscribers, total.views],
  );
  let saved = 0;
  for (const video of videos) {
    const count = counts.get(video.videoId);
    if (!count) {
      notes.push(`쇼츠 #${video.episodeId}: 유튜브에서 찾을 수 없습니다(지운 영상).`);
      continue;
    }
    const seen = watch.get(video.videoId);
    await query(
      `insert into video_stats (episode_id, day, views, likes, comments, engaged_views, avg_view_seconds, avg_view_pct, subscribers_gained)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       on conflict (episode_id, day) do update set views = excluded.views, likes = excluded.likes, comments = excluded.comments,
         engaged_views = coalesce(excluded.engaged_views, video_stats.engaged_views),
         avg_view_seconds = coalesce(excluded.avg_view_seconds, video_stats.avg_view_seconds),
         avg_view_pct = coalesce(excluded.avg_view_pct, video_stats.avg_view_pct),
         subscribers_gained = coalesce(excluded.subscribers_gained, video_stats.subscribers_gained)`,
      [video.episodeId, day, count.views, count.likes, count.comments, seen?.engagedViews ?? null, seen?.avgViewSeconds ?? null, seen?.avgViewPct ?? null, seen?.subscribersGained ?? null],
    );
    saved++;
  }

  const commented = videos.filter((video) => counts.get(video.videoId)?.comments);
  if (commented.length) await collectComments(commented, env.YOUTUBE_API_KEY, notes, now, fetchImpl);
  return saved;
}

async function collectComments(videos: PublishedVideo[], apiKey: string | undefined, notes: string[], now: Date, fetchImpl: typeof fetch): Promise<void> {
  if (!apiKey) {
    notes.push('댓글 내용은 YOUTUBE_API_KEY 가 없어 읽지 않았습니다(댓글 수는 기록) → docs/youtube-setup.md "성과 수집"');
    return;
  }
  for (const video of videos) {
    try {
      for (const comment of await fetchComments(apiKey, video.videoId, fetchImpl))
        await query(
          `insert into video_comments (id, episode_id, text, likes, published_at, fetched_at) values ($1, $2, $3, $4, $5, $6)
           on conflict (id) do update set text = excluded.text, likes = excluded.likes, fetched_at = excluded.fetched_at`,
          [comment.id, video.episodeId, comment.text, comment.likes, comment.publishedAt, now],
        );
    } catch (error) {
      // 키 문제면 영상마다 같은 오류라 한 번만 적고 그만둔다.
      notes.push(`쇼츠 #${video.episodeId} ${messageOf(error)}`);
      return;
    }
  }
}
