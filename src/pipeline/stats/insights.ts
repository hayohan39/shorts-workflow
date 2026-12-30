import { query } from "@/lib/db";
import { addDays, type VideoStanding } from "@/pipeline/stats/report";

// 성과 화면의 KPI 와 상세 분석. 매일 남긴 누적값(video_stats)에서 하루치·7일치를 뺄셈으로 구한다.

export interface DayViews {
  day: string;
  views: number;
}

export interface Snapshot {
  episodeId: number;
  /** 수집한 한국 날짜 */
  day: string;
  views: number;
  publishedDay: string;
}

/**
 * 하루에 늘어난 조회수. 수집은 아침에 하므로 그날 기록은 전날 조회로 본다.
 * 수집을 시작하기 전에 공개한 쇼츠의 첫 기록은 언제 쌓인 것인지 몰라 세지 않는다. 수집을 거른 날의 몫은 다음 기록에 합쳐진다.
 */
export function dailyViews(snapshots: Snapshot[]): DayViews[] {
  const days = [...new Set(snapshots.map((snapshot) => snapshot.day))].sort();
  const totals = new Map(days.slice(1).map((day) => [day, 0]));
  const byVideo = Map.groupBy(snapshots, (snapshot) => snapshot.episodeId);
  for (const list of byVideo.values()) {
    list.sort((a, b) => a.day.localeCompare(b.day));
    for (const [index, { day, views, publishedDay }] of list.entries()) {
      const before = index ? list[index - 1].views : publishedDay >= days[0] ? 0 : null;
      if (before !== null && totals.has(day)) totals.set(day, totals.get(day)! + Math.max(0, views - before));
    }
  }
  return [...totals].map(([day, views]) => ({ day: addDays(day, -1), views }));
}

/** 채널별 하루 조회수(오래된 날부터). */
export async function viewsByChannel(): Promise<Map<string, DayViews[]>> {
  const rows = await query<{ channel: string; episodeId: number; day: string; views: string; publishedDay: string }>(
    `select e.channel, s.episode_id as "episodeId", to_char(s.day, 'YYYY-MM-DD') as day, s.views,
            to_char((select max(u.published_at) from uploads u where u.episode_id = e.id) at time zone 'Asia/Seoul', 'YYYY-MM-DD') as "publishedDay"
       from video_stats s join episodes e on e.id = s.episode_id`,
  );
  const byChannel = Map.groupBy(rows, (row) => row.channel);
  return new Map([...byChannel].map(([channel, list]) => [channel, dailyViews(list.map((row) => ({ ...row, views: Number(row.views) })))]));
}

export interface Window {
  value: number;
  /** 값에 들어간 날 수(기록을 시작한 지 얼마 안 됐으면 7보다 작다) */
  days: number;
  /** 그 앞 7일. 7일이 다 있을 때만 */
  previous: number | null;
}

const WEEK = 7;

export function lastWeek(days: DayViews[]): Window {
  const sum = (list: DayViews[]) => list.reduce((total, day) => total + day.views, 0);
  const current = days.slice(-WEEK);
  const before = days.slice(-2 * WEEK, -WEEK);
  return { value: sum(current), days: current.length, previous: before.length === WEEK ? sum(before) : null };
}

/** 채널별 구독자와 7일 전(없으면 가장 오래된 기록)부터의 변화. */
export async function subscribersByChannel(): Promise<Map<string, { now: number; change: number | null }>> {
  const rows = await query<{ channel: string; now: string; before: string | null }>(
    `select distinct on (c.channel) c.channel, c.subscribers as now,
            (select b.subscribers from channel_stats b where b.channel = c.channel and b.subscribers is not null and b.day >= c.day - 7 and b.day < c.day
              order by b.day limit 1) as before
       from channel_stats c where c.subscribers is not null order by c.channel, c.day desc`,
  );
  return new Map(rows.map((row) => [row.channel, { now: Number(row.now), change: row.before === null ? null : Number(row.now) - Number(row.before) }]));
}

/** 채널별 최근 7일 비용(USD). */
export async function costByChannel(now = new Date()): Promise<Map<string, number>> {
  const rows = await query<{ channel: string; usd: string }>(
    "select channel, sum(usd) as usd from usage_events where channel is not null and created_at > $1::timestamptz - interval '7 days' group by channel",
    [now],
  );
  return new Map(rows.map((row) => [row.channel, Number(row.usd)]));
}

export interface Audience {
  /** 화면에 뜬 것 중 넘기지 않고 멈춰서 본 비율(%) */
  stay: number;
  /** 멈춰서 본 사람이 영상의 몇 %를 봤는가(다시 보면 100을 넘는다) */
  watch: number;
}

const measured = (video: VideoStanding) => video.engagedViews !== null && video.avgViewPct !== null && video.views > 0;

/** 여러 쇼츠를 합친 비율. 조회가 많은 쇼츠가 그만큼 크게 들어간다. 집계된 것이 없으면 null. */
export function audienceOf(videos: VideoStanding[]): Audience | null {
  const list = videos.filter(measured);
  const views = list.reduce((sum, video) => sum + video.views, 0);
  const engaged = list.reduce((sum, video) => sum + video.engagedViews!, 0);
  if (!engaged) return null;
  return { stay: (engaged / views) * 100, watch: list.reduce((sum, video) => sum + video.avgViewPct! * video.engagedViews!, 0) / engaged };
}

/** 이보다 적게 본 쇼츠의 비율은 몇 사람에 흔들려 판단하지 않는다. */
export const MIN_VIEWS = 100;
const LOW_STAY = 25;
const LOW_WATCH = 50;
const HIGH_WATCH = 90;

export interface Diagnosis {
  label: string;
  tone: "good" | "bad" | "plain";
  /** 무엇을 고치면 되는지 */
  hint: string;
}

/** 어디서 떠났는지 한 줄 진단. 기준은 화면에도 적는다. */
export function diagnose(video: VideoStanding): Diagnosis {
  if (!measured(video)) return { label: "집계 전", tone: "plain", hint: "유튜브 집계는 공개하고 이삼일 뒤에 나옵니다." };
  if (video.views < MIN_VIEWS) return { label: "판단하기 이름", tone: "plain", hint: `조회 ${MIN_VIEWS}회가 넘으면 판단합니다.` };
  const watch = video.avgViewPct!;
  if ((video.engagedViews! / video.views) * 100 < LOW_STAY) return { label: "첫 화면에서 지나침", tone: "bad", hint: "첫 장면 그림과 첫 문장이 눈길을 덜 끌었습니다." };
  if (watch < LOW_WATCH) return { label: "중간에 넘김", tone: "bad", hint: "멈춰 세웠지만 이야기가 붙잡지 못했습니다. 답을 더 빨리 주거나 짧게 해 보세요." };
  if (watch >= HIGH_WATCH) return { label: "끝까지 봄", tone: "good", hint: "멈춘 사람이 거의 끝까지 봤습니다. 비슷한 소재와 전개를 더 해 볼 만합니다." };
  return { label: "보통", tone: "plain", hint: "눈에 띄는 이탈은 없습니다." };
}

export interface CategoryResult {
  name: string;
  count: number;
  /** 편당 조회수 가운데 값(한 편만 크게 터진 것에 끌려가지 않게) */
  median: number;
}

/** 카테고리별 편당 조회수, 많은 순. 비교할 카테고리가 둘이 안 되면 빈 목록. */
export function byCategory(videos: VideoStanding[]): CategoryResult[] {
  const groups = Map.groupBy(
    videos.filter((video) => video.category),
    (video) => video.category!,
  );
  if (groups.size < 2) return [];
  return [...groups]
    .map(([name, list]) => {
      const views = list.map((video) => video.views).sort((a, b) => a - b);
      const middle = Math.floor(views.length / 2);
      return { name, count: list.length, median: views.length % 2 ? views[middle] : Math.round((views[middle - 1] + views[middle]) / 2) };
    })
    .sort((a, b) => b.median - a.median);
}
