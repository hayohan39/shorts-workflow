import { query, transaction } from "@/lib/db";

// 자동 운전의 주제 큐(autopilot_topics). 채우고 꺼내는 순서는 autopilot/run.ts.

export type TopicStatus = "drafting" | "queued" | "used" | "dropped";

export interface Topic {
  id: number;
  episodeId: number;
  title: string;
  score: number | null;
  reason: string | null;
  createdAt: Date;
}

const COLUMNS = `t.id, t.episode_id as "episodeId", t.title, t.score, t.reason, t.created_at as "createdAt"`;

export async function addTopic(channel: string, episodeId: number, title: string): Promise<void> {
  await query("insert into autopilot_topics (channel, episode_id, title) values ($1, $2, $3)", [channel, episodeId, title]);
}

/** 지난번에 검증을 끝내지 못한 주제(실행이 끊겼거나 외부 서비스 오류). 새로 만들지 않고 이것부터 이어서 한다. */
export async function draftingTopics(channel: string): Promise<Topic[]> {
  return query<Topic>(
    `select ${COLUMNS} from autopilot_topics t join episodes e on e.id = t.episode_id
      where t.channel = $1 and t.status = 'drafting' order by t.id`,
    [channel],
  );
}

/** 차례를 기다리는 주제, 만들 순서대로(만들다 실패해 되돌아온 것은 뒤로). 사람이 이미 손댄(대본 승인 상태가 아닌) 쇼츠는 뺀다. */
export async function queuedTopics(channel: string): Promise<Topic[]> {
  return query<Topic>(
    `select ${COLUMNS} from autopilot_topics t join episodes e on e.id = t.episode_id
      where t.channel = $1 and t.status = 'queued' and e.status = 'approved' order by (select count(*) from autopilot_runs r where r.episode_id = e.id and r.status = 'failed'), t.score desc nulls last, t.id`,
    [channel],
  );
}

export async function droppedTopics(channel: string, limit = 10): Promise<Topic[]> {
  return query<Topic>(
    `select ${COLUMNS} from autopilot_topics t join episodes e on e.id = t.episode_id
      where t.channel = $1 and t.status = 'dropped' order by t.decided_at desc limit $2`,
    [channel, limit],
  );
}

/** 추천 프롬프트에 붙이는 참고: 최근 심사에서 떨어진 주제와 이유(같은 이유로 또 떨어지지 않게). */
export async function droppedLines(channel: string): Promise<string[]> {
  // 이번 실행에서 점수가 낮아 새로 추천받는 중이면, 아직 떨어뜨리지 않은 것의 이유도 넘긴다.
  const dropped = [...(await draftingTopics(channel)).filter((topic) => topic.reason), ...(await droppedTopics(channel, 6))].slice(0, 6);
  return dropped.length ? ["", "최근 심사에서 떨어진 주제와 이유(같은 약점이 있는 주제를 다시 내지 않는다):", ...dropped.map((topic) => `- ${topic.title}: ${topic.reason ?? ""}`)] : [];
}

/** 주제 검증 점수. 사실 검토까지 통과해야 큐에 들어간다. */
export async function scoreTopic(episodeId: number, score: number, reason: string): Promise<void> {
  await query("update autopilot_topics set score = $2, reason = $3 where episode_id = $1", [episodeId, score, reason.slice(0, 1000)]);
}

/** 외부 서비스 문제로 만들다 멈춘 주제를 큐에 되돌린다. 만들어 둔 장면은 그대로 이어 쓴다. */
export async function requeueTopic(episodeId: number): Promise<void> {
  await transaction(async (client) => {
    await client.query("update episodes set status = 'approved', step = null, step_state = null, error = null, updated_at = now() where id = $1", [episodeId]);
    await client.query("update autopilot_topics set status = 'queued', decided_at = now() where episode_id = $1", [episodeId]);
  });
}

/** 결정을 적는다. 탈락하면 편집형 소재를 풀에 돌려줘 다른 이야기에 쓸 수 있게 한다. */
export async function decideTopic(episodeId: number, status: "queued" | "used" | "dropped", verdict: { score?: number; reason?: string } = {}): Promise<void> {
  await transaction(async (client) => {
    await client.query(
      `update autopilot_topics set status = $2, score = coalesce($3, score), reason = coalesce($4, reason), decided_at = now() where episode_id = $1`,
      [episodeId, status, verdict.score ?? null, verdict.reason?.slice(0, 1000) ?? null],
    );
    if (status === "dropped")
      // 같은 소재로 먼저 만든 다른 쇼츠가 있으면 돌려주지 않는다.
      await client.query(
        `update clip_candidates c set pool_used_at = null
          where c.id = any(select unnest(clip_ids) from ideas where episode_id = $1)
            and not exists (select 1 from ideas i where i.status = 'used' and c.id = any(i.clip_ids) and i.episode_id is distinct from $1
              and not exists (select 1 from autopilot_topics t where t.episode_id = i.episode_id and t.status = 'dropped'))`,
        [episodeId],
      );
  });
}

/** 사람이 볼 필요 없는 쇼츠: 검증 중이거나 차례를 기다리는 주제(waiting)와 탈락한 주제(dropped). 사람이 이어서 만들기 시작하면 빠진다. */
export async function parkedEpisodes(): Promise<{ waiting: Set<number>; dropped: Set<number> }> {
  const rows = await query<{ id: number; dropped: boolean }>(
    `select e.id, t.status = 'dropped' as dropped from autopilot_topics t join episodes e on e.id = t.episode_id
      where t.status = 'drafting' or (t.status = 'queued' and e.status = 'approved')
         or (t.status = 'dropped' and e.status in ('queued', 'script_review', 'failed') and (e.step is null or e.step = 'script'))`,
  );
  const pick = (dropped: boolean) => new Set(rows.filter((row) => row.dropped === dropped).map((row) => row.id));
  return { waiting: pick(false), dropped: pick(true) };
}
