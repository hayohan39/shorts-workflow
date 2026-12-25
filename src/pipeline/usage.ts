import { query } from "@/lib/db";
import { roundCost, type RoundUsage } from "@/pipeline/script/pricing";

// 사용량 기록(usage_events)과 통계 탭용 집계. 유료 API 를 부를 때마다 한 줄을 남긴다.
// 기록이 실패해도 작업은 멈추지 않는다(통계는 부가 기능). 비용은 단가로 계산한 예상치다.

export const USAGE_KINDS = [
  "script",
  "ideas",
  "clip_keywords",
  "music_title",
  "music_prompts",
  "review",
  "report",
  "scene_video",
  "scene_image",
  "music_image",
  "narration",
] as const;
export type UsageKind = (typeof USAGE_KINDS)[number];
export type UsageProvider = "anthropic" | "gemini" | "google_tts";

export const KIND_LABELS: Record<UsageKind, string> = {
  script: "대본 생성",
  ideas: "추천(기획안)",
  clip_keywords: "소재 검색·고르기",
  music_title: "곡 제목 짓기",
  music_prompts: "하박 이미지 프롬프트",
  review: "AI 리뷰",
  report: "주간 보고서",
  scene_video: "장면 영상",
  scene_image: "장면 이미지",
  music_image: "하박 이미지",
  narration: "내레이션",
};

/** 차트에서 묶는 큰 갈래. 순서가 색 순서다(바꾸면 색이 바뀐다). */
export const USAGE_GROUPS = [
  { id: "script", label: "대본", kinds: ["script"] },
  { id: "ideas", label: "추천", kinds: ["ideas"] },
  { id: "video", label: "장면 영상", kinds: ["scene_video"] },
  { id: "image", label: "이미지", kinds: ["scene_image", "music_image"] },
  { id: "assist", label: "기타 Claude", kinds: ["clip_keywords", "music_title", "music_prompts", "review", "report"] },
] as const satisfies readonly { id: string; label: string; kinds: readonly UsageKind[] }[];
export type UsageGroupId = (typeof USAGE_GROUPS)[number]["id"];

export function groupOf(kind: UsageKind): UsageGroupId | null {
  return USAGE_GROUPS.find((group) => (group.kinds as readonly UsageKind[]).includes(kind))?.id ?? null;
}

export interface UsageInput {
  kind: UsageKind;
  provider: UsageProvider;
  model?: string | null;
  channel?: string | null;
  episodeId?: number | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  cacheReadTokens?: number | null;
  cacheWriteTokens?: number | null;
  webSearches?: number;
  /** 영상 초 / 이미지 장 / 내레이션 글자 */
  units?: number | null;
  usd: number | null;
}

/** 한 줄 기록. 채널을 안 주면 에피소드의 채널로 채운다. 실패하면 경고만 남긴다. */
export async function recordUsage(input: UsageInput): Promise<void> {
  try {
    await query(
      `insert into usage_events (kind, provider, model, channel, episode_id, input_tokens, output_tokens,
                                 cache_read_tokens, cache_write_tokens, web_searches, units, usd)
       values ($1, $2, $3, coalesce($4, (select channel from episodes where id = $5)), $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        input.kind,
        input.provider,
        input.model ?? null,
        input.channel ?? null,
        input.episodeId ?? null,
        input.inputTokens ?? null,
        input.outputTokens ?? null,
        input.cacheReadTokens ?? null,
        input.cacheWriteTokens ?? null,
        input.webSearches ?? 0,
        input.units ?? null,
        input.usd,
      ],
    );
  } catch (error) {
    console.warn(`사용량 기록 실패(${input.kind}): ${error instanceof Error ? error.message : String(error)}`);
  }
}

export interface UsageContext {
  kind: UsageKind;
  channel?: string | null;
  episodeId?: number | null;
}

/** Claude 호출 함수를 감싸 응답마다 토큰·비용을 기록한다(실패한 작업의 응답도 비용이 들었으니 남는다). */
export function meterClaude<P, R extends { model: string; usage: RoundUsage }>(
  send: (params: P) => Promise<R>,
  context: UsageContext,
): (params: P) => Promise<R> {
  return async (params) => {
    const response = await send(params);
    const usage = response.usage;
    await recordUsage({
      ...context,
      provider: "anthropic",
      model: response.model,
      inputTokens: usage.input_tokens,
      outputTokens: usage.output_tokens,
      cacheReadTokens: usage.cache_read_input_tokens ?? 0,
      cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
      webSearches: usage.server_tool_use?.web_search_requests ?? 0,
      usd: roundCost(response.model, usage),
    });
    return response;
  };
}

// ── 통계 ────────────────────────────────────────────────────────────────

export const USAGE_RANGES = [
  { id: "month", label: "이번 달" },
  { id: "30d", label: "최근 30일" },
  { id: "all", label: "전체" },
] as const;
export type UsageRange = (typeof USAGE_RANGES)[number]["id"];

export function parseRange(value: string | string[] | undefined): UsageRange {
  return USAGE_RANGES.some((range) => range.id === value) ? (value as UsageRange) : "month";
}

const TIME_ZONE = "Asia/Seoul";
const DAY_MS = 86_400_000;

/** 한국 날짜 YYYY-MM-DD */
export function seoulDay(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(date);
}

/** 기간 시작(한국 날짜). 전체는 null. */
export function rangeStartDay(range: UsageRange, now = new Date()): string | null {
  if (range === "all") return null;
  if (range === "30d") return seoulDay(new Date(now.getTime() - 29 * DAY_MS));
  return `${seoulDay(now).slice(0, 8)}01`;
}

/** from~to(포함) 의 날짜를 빠짐없이. 빈 날도 막대 자리가 있어야 흐름이 보인다. */
export function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += DAY_MS) {
    days.push(new Date(t).toISOString().slice(0, 10));
  }
  return days;
}

export interface UsageTotals {
  usd: number;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  webSearches: number;
}

export interface KindUsage extends UsageTotals {
  kind: UsageKind;
  units: number;
  /** 토큰을 기록하지 않은 줄(예전 기록)이 섞여 있는가 */
  untracked: number;
}

export interface DailyUsage {
  day: string;
  groups: Partial<Record<UsageGroupId, number>>;
  usd: number;
}

export interface UsageReport {
  range: UsageRange;
  since: string | null;
  totals: UsageTotals & { claudeUsd: number; geminiUsd: number; videoSeconds: number; images: number; narrationChars: number };
  kinds: KindUsage[];
  days: DailyUsage[];
  channels: { channel: string | null; label: string; usd: number; calls: number }[];
  models: (UsageTotals & { model: string; provider: UsageProvider })[];
  videoEpisodes: { id: number; topic: string; label: string; calls: number; seconds: number; usd: number }[];
  episodes: { id: number; topic: string; label: string; usd: number }[];
  /** Anthropic 실제 청구(같은 기간, UTC 날짜 기준). 조회한 적 없으면 null */
  anthropicBilled: number | null;
}

const num = (value: string | number | null | undefined) => Number(value ?? 0);

export async function usageReport(range: UsageRange, now = new Date()): Promise<UsageReport> {
  const since = rangeStartDay(range, now);
  // 한국 날짜 기준으로 자른다. since 가 null 이면 전체.
  const where = `($1::date is null or (u.created_at at time zone '${TIME_ZONE}')::date >= $1::date)`;
  const [kindRows, dayRows, channelRows, modelRows, episodeRows, videoRows, billedRows] = await Promise.all([
    query<{
      kind: UsageKind;
      usd: string;
      calls: number;
      input: string;
      output: string;
      searches: string;
      units: string;
      untracked: number;
    }>(
      `select kind, coalesce(sum(usd), 0) as usd, count(*)::int as calls,
              coalesce(sum(coalesce(input_tokens, 0) + coalesce(cache_read_tokens, 0) + coalesce(cache_write_tokens, 0)), 0) as input,
              coalesce(sum(output_tokens), 0) as output, coalesce(sum(web_searches), 0) as searches,
              coalesce(sum(units), 0) as units,
              (count(*) filter (where provider = 'anthropic' and output_tokens is null))::int as untracked
         from usage_events u where ${where} group by kind`,
      [since],
    ),
    query<{ day: string; kind: UsageKind; usd: string }>(
      `select to_char((u.created_at at time zone '${TIME_ZONE}')::date, 'YYYY-MM-DD') as day, kind, coalesce(sum(usd), 0) as usd
         from usage_events u where ${where} group by 1, 2 order by 1`,
      [since],
    ),
    query<{ channel: string | null; name: string | null; emoji: string | null; usd: string; calls: number }>(
      `select u.channel, c.name, c.emoji, coalesce(sum(u.usd), 0) as usd, count(*)::int as calls
         from usage_events u left join channels c on c.slug = u.channel
        where ${where} group by u.channel, c.name, c.emoji, c.position order by usd desc`,
      [since],
    ),
    query<{
      model: string;
      provider: UsageProvider;
      usd: string;
      calls: number;
      input: string;
      output: string;
      searches: string;
    }>(
      `select coalesce(model, '(모델 기록 없음)') as model, provider, coalesce(sum(usd), 0) as usd, count(*)::int as calls,
              coalesce(sum(coalesce(input_tokens, 0) + coalesce(cache_read_tokens, 0) + coalesce(cache_write_tokens, 0)), 0) as input,
              coalesce(sum(output_tokens), 0) as output, coalesce(sum(web_searches), 0) as searches
         from usage_events u where ${where} group by 1, 2 order by usd desc`,
      [since],
    ),
    query<{ id: number; topic: string; name: string | null; emoji: string | null; usd: string }>(
      `select e.id, e.topic, c.name, c.emoji, sum(u.usd) as usd
         from usage_events u join episodes e on e.id = u.episode_id left join channels c on c.slug = e.channel
        where ${where} group by e.id, e.topic, c.name, c.emoji having sum(u.usd) > 0 order by usd desc limit 5`,
      [since],
    ),
    query<{ id: number; topic: string; name: string | null; emoji: string | null; calls: number; seconds: string; usd: string }>(
      `select e.id, e.topic, c.name, c.emoji, count(*)::int as calls, sum(u.units) as seconds, sum(u.usd) as usd
         from usage_events u join episodes e on e.id = u.episode_id left join channels c on c.slug = e.channel
        where ${where} and u.kind = 'scene_video'
        group by e.id, e.topic, c.name, c.emoji having sum(u.usd) > 0 order by usd desc, e.id desc limit 5`,
      [since],
    ),
    query<{ usd: string | null; fetched: Date | null }>(
      `select sum(amount_usd) as usd, max(fetched_at) as fetched from api_costs
        where provider = 'anthropic' and ($1::date is null or day >= $1::date)`,
      [since],
    ),
  ]);

  const kinds: KindUsage[] = kindRows
    .map((row) => ({
      kind: row.kind,
      usd: num(row.usd),
      calls: row.calls,
      inputTokens: num(row.input),
      outputTokens: num(row.output),
      webSearches: num(row.searches),
      units: num(row.units),
      untracked: row.untracked,
    }))
    .sort((a, b) => b.usd - a.usd || b.calls - a.calls);
  const sum = (pick: (kind: KindUsage) => number, filter: (kind: KindUsage) => boolean = () => true) =>
    kinds.filter(filter).reduce((total, kind) => total + pick(kind), 0);
  const isGemini = (kind: KindUsage) => ["scene_video", "scene_image", "music_image"].includes(kind.kind);

  const label = (name: string | null, emoji: string | null) => (name ? `${emoji ? `${emoji} ` : ""}${name}` : "채널 없음");

  return {
    range,
    since,
    totals: {
      usd: sum((kind) => kind.usd),
      calls: sum((kind) => kind.calls),
      inputTokens: sum((kind) => kind.inputTokens),
      outputTokens: sum((kind) => kind.outputTokens),
      webSearches: sum((kind) => kind.webSearches),
      claudeUsd: sum(
        (kind) => kind.usd,
        (kind) => groupOf(kind.kind) !== null && !isGemini(kind),
      ),
      geminiUsd: sum((kind) => kind.usd, isGemini),
      videoSeconds: sum(
        (kind) => kind.units,
        (kind) => kind.kind === "scene_video",
      ),
      images: sum(
        (kind) => kind.units,
        (kind) => kind.kind === "scene_image" || kind.kind === "music_image",
      ),
      narrationChars: sum(
        (kind) => kind.units,
        (kind) => kind.kind === "narration",
      ),
    },
    kinds,
    days: fillDays(dayRows, since ?? dayRows[0]?.day ?? seoulDay(now), seoulDay(now)),
    channels: channelRows.map((row) => ({
      channel: row.channel,
      label: label(row.name, row.emoji),
      usd: num(row.usd),
      calls: row.calls,
    })),
    models: modelRows.map((row) => ({
      model: row.model,
      provider: row.provider,
      usd: num(row.usd),
      calls: row.calls,
      inputTokens: num(row.input),
      outputTokens: num(row.output),
      webSearches: num(row.searches),
    })),
    videoEpisodes: videoRows.map((row) => ({
      id: row.id, topic: row.topic, label: label(row.name, row.emoji),
      calls: row.calls, seconds: num(row.seconds), usd: num(row.usd),
    })),
    episodes: episodeRows.map((row) => ({ id: row.id, topic: row.topic, label: label(row.name, row.emoji), usd: num(row.usd) })),
    anthropicBilled: billedRows[0]?.fetched ? num(billedRows[0].usd) : null,
  };
}

/** 날짜·작업별 줄을 하루 단위 막대로(빈 날 포함). */
export function fillDays(rows: { day: string; kind: UsageKind; usd: string | number }[], from: string, to: string): DailyUsage[] {
  const byDay = new Map(daysBetween(from, to).map((day) => [day, { day, groups: {}, usd: 0 } as DailyUsage]));
  for (const row of rows) {
    const group = groupOf(row.kind);
    const day = byDay.get(row.day);
    if (!group || !day) continue;
    const usd = num(row.usd);
    day.groups[group] = (day.groups[group] ?? 0) + usd;
    day.usd += usd;
  }
  return [...byDay.values()];
}
