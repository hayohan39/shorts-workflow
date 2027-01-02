import { query, transaction } from "@/lib/db";
import { redact } from "@/lib/health";
import type { AutopilotSettings } from "@/pipeline/channels";

// 자동 운전 실행과 AI 리뷰 기록. 실행 순서는 autopilot/run.ts, 화면은 /channels/<채널>/autopilot.

/** 이만큼 소식이 없으면 Actions 가 죽은 것으로 본다. */
const STALE_MS = 60 * 60 * 1000;
/** 연달아 이만큼 실패하면 쉰다(비용 낭비 방지). 설정을 저장하면 다시 시작한다. */
export const MAX_FAILURES = 3;
const PROGRESS_MAX = 200;

export type RunStatus = "running" | "ready" | "scheduled" | "review" | "failed";

export const RUN_STATUS_LABELS: Record<RunStatus, string> = {
  running: "만드는 중",
  ready: "업로드 대기",
  scheduled: "예약함",
  review: "확인 대기",
  failed: "멈춤",
};

export interface AutopilotRun {
  id: number;
  channel: string;
  episodeId: number | null;
  status: RunStatus;
  progress: string | null;
  error: string | null;
  publishAt: Date;
  runUrl: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const COLUMNS = `id, channel, episode_id as "episodeId", status, progress, error, publish_at as "publishAt", run_url as "runUrl",
  created_at as "createdAt", updated_at as "updatedAt"`;

export function isRunActive(run: Pick<AutopilotRun, "status" | "updatedAt">, now = Date.now()): boolean {
  return (run.status === "running" || run.status === "ready") && now - run.updatedAt.getTime() < STALE_MS;
}

export async function listRuns(channel: string, limit = 10): Promise<AutopilotRun[]> {
  return query<AutopilotRun>(`select ${COLUMNS} from autopilot_runs where channel = $1 order by id desc limit $2`, [channel, limit]);
}

/** 실행을 시작한다. 같은 채널에서 이미 도는 중이면 null. 소식이 끊긴 예전 실행은 멈춘 것으로 적는다. */
export async function startRun(channel: string, publishAt: Date, runUrl: string | null, now = Date.now()): Promise<AutopilotRun | null> {
  return transaction(async (client) => {
    await client.query("select slug from channels where slug = $1 for update", [channel]);
    await client.query(
      `update autopilot_runs set status = 'failed', error = '실행이 중간에 끊겼습니다.', updated_at = now()
        where channel = $1 and status in ('running', 'ready') and updated_at < $2`,
      [channel, new Date(now - STALE_MS)],
    );
    const { rows: active } = await client.query("select 1 from autopilot_runs where channel = $1 and status in ('running', 'ready')", [channel]);
    if (active.length) return null;
    const { rows } = await client.query<AutopilotRun>(
      `insert into autopilot_runs (channel, publish_at, run_url) values ($1, $2, $3) returning ${COLUMNS}`,
      [channel, publishAt, runUrl],
    );
    return rows[0];
  });
}

export async function updateRun(
  id: number,
  change: { status?: RunStatus; episodeId?: number; progress?: string | null; error?: string; publishAt?: Date },
): Promise<void> {
  await query(
    `update autopilot_runs set status = coalesce($2, status), episode_id = coalesce($3, episode_id), progress = $4,
        error = coalesce($5, error), publish_at = coalesce($6, publish_at), updated_at = now() where id = $1`,
    [
      id,
      change.status ?? null,
      change.episodeId ?? null,
      change.progress?.slice(0, PROGRESS_MAX) ?? null,
      change.error ? redact(change.error).slice(0, 2000) : null,
      change.publishAt ?? null,
    ],
  );
}

/** 영상까지 만들어 업로드만 남은 실행. */
export async function readyRun(channel: string): Promise<AutopilotRun | null> {
  const [run] = await query<AutopilotRun>(
    `select ${COLUMNS} from autopilot_runs where channel = $1 and status = 'ready' order by id desc limit 1`,
    [channel],
  );
  return run ?? null;
}

/** 다 만들었지만 업로드에 실패한 자동 운전 쇼츠. 새로 만들지 않고 이것부터 올린다. */
export async function leftoverEpisode(channel: string): Promise<number | null> {
  const [row] = await query<{ id: number }>(
    `select e.id from episodes e
      where e.channel = $1 and e.youtube_video_id is null
        and (e.status = 'ready' or (e.status = 'failed' and e.step = 'upload'))
        and exists (select 1 from autopilot_runs r where r.episode_id = e.id)
      order by e.id limit 1`,
    [channel],
  );
  return row?.id ?? null;
}

/** 채널의 마지막 공개(예정) 시각. 사람이 올리거나 예약한 것도 센다. */
export async function lastPublishAt(channel: string): Promise<Date | null> {
  const [row] = await query<{ at: Date | null }>(
    "select max(u.published_at) as at from uploads u join episodes e on e.id = u.episode_id where e.channel = $1",
    [channel],
  );
  return row.at;
}

/** 이번 달(한국 시간) 이 채널에 쓴 예상 비용(USD). 사람이 만든 것도 센다. */
export async function spentThisMonth(channel: string): Promise<number> {
  const [row] = await query<{ usd: string }>(
    `select coalesce(sum(usd), 0) as usd from usage_events
      where channel = $1 and created_at >= date_trunc('month', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul'`,
    [channel],
  );
  return Number(row.usd);
}

/** 설정을 저장한 뒤로 마지막 성공 다음부터 연달아 실패한 횟수. */
export async function failuresInRow(channel: string, since: Date): Promise<number> {
  const [row] = await query<{ count: number }>(
    `select count(*)::int as count from autopilot_runs
      where channel = $1 and status = 'failed' and created_at > $2
        and id > coalesce((select max(id) from autopilot_runs where channel = $1 and status in ('scheduled', 'review')), 0)`,
    [channel, since],
  );
  return row.count;
}

/** 지금 자동 운전을 쉬는 이유. 쉬지 않으면 null. */
export async function pausedReason(channel: string, settings: AutopilotSettings): Promise<string | null> {
  const spent = await spentThisMonth(channel);
  if (spent >= settings.monthlyUsd) return `이번 달 비용 $${spent.toFixed(2)} 가 한도 $${settings.monthlyUsd} 에 닿아 다음 달까지 쉽니다.`;
  if ((await failuresInRow(channel, settings.resumedAt)) >= MAX_FAILURES)
    return `${MAX_FAILURES}번 연달아 실패해 쉬고 있습니다. 아래 기록의 이유를 본 뒤 설정을 다시 저장하면 이어서 합니다.`;
  return null;
}

/** 자동 운전이 지금 만들고 있는 쇼츠(대시보드의 "내 차례"에서 뺀다). */
export async function autopilotEpisodeIds(now = Date.now()): Promise<Set<number>> {
  const rows = await query<{ id: number }>(
    `select episode_id as id from autopilot_runs
      where episode_id is not null and status in ('running', 'ready') and updated_at > $1`,
    [new Date(now - STALE_MS)],
  );
  return new Set(rows.map((row) => row.id));
}

// ── AI 리뷰 ──────────────────────────────────────────────

/** 만드는 순서대로. */
export const REVIEW_STAGES = ["topic", "script", "voice", "final"] as const;
export type ReviewStage = (typeof REVIEW_STAGES)[number];
export const STAGE_LABELS: Record<ReviewStage, string> = { topic: "주제", script: "대본", voice: "목소리", final: "완성 영상" };
/** 단계마다 무엇을 보는지(화면 안내). */
export const STAGE_CHECKS: Record<ReviewStage, string> = {
  topic: "첫 문장, 관심의 넓이, 끝까지 끄는 힘, 쇼츠에 맞는지, 최근 쇼츠와 겹치는지",
  script: "사실 근거, 건강 표현, 이야기 흐름, 어색한 문장",
  voice: "읽는 속도, 중간에 끊긴 곳, 소리 크기(발음은 확인하지 못함)",
  final: "장면이 내용과 맞는지, 잘린 이미지, 어색한 그림, 가려진 자막, 끊긴 소리, 검은 화면",
};

export interface ReviewIssue {
  /** 장면 번호. 전체에 관한 것이면 null */
  scene: number | null;
  /** blocker 가 하나라도 있으면 통과하지 못한다 */
  severity: "blocker" | "minor";
  problem: string;
  fix: string;
}

export interface AiReview {
  id: number;
  stage: ReviewStage;
  scriptVersion: number;
  passed: boolean;
  issues: ReviewIssue[];
  model: string;
  createdAt: Date;
}

export async function saveReview(input: Omit<AiReview, "id" | "createdAt"> & { episodeId: number }): Promise<void> {
  await query("insert into ai_reviews (episode_id, stage, script_version, passed, issues, model) values ($1, $2, $3, $4, $5, $6)", [
    input.episodeId,
    input.stage,
    input.scriptVersion,
    input.passed,
    JSON.stringify(input.issues),
    input.model,
  ]);
}

/** 쇼츠 여러 편의 검토 기록(쇼츠 번호 → 최근 것부터). */
export async function reviewsOf(episodeIds: number[]): Promise<Map<number, AiReview[]>> {
  const lists = await Promise.all(episodeIds.map(async (id) => [id, await listReviews(id)] as const));
  return new Map(lists);
}

export async function listReviews(episodeId: number): Promise<AiReview[]> {
  return query<AiReview>(
    `select id, stage, script_version as "scriptVersion", passed, issues, model, created_at as "createdAt"
      from ai_reviews where episode_id = $1 order by id desc`,
    [episodeId],
  );
}
