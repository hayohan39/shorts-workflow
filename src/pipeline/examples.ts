import { query } from "@/lib/db";
import { latestScript } from "@/pipeline/scripts";

// 채널별 참고 사례(좋은 예·피할 예). 사용자가 추천 카드·대본 탭에서 저장하고, 다음 추천·대본 요청에 같이 보낸다.
// 프롬프트만으로는 잡히지 않는 "이 채널다운 느낌"을 실제 사례로 보여 주기 위해서다.
//   idea   : 추천 기획안(생성형)·스토리 후보(편집형)·노래 시나리오(하박) → 추천 요청에
//   script : 대본(제목 + 장면별 내레이션) → 대본 요청에

export type ExampleKind = "idea" | "script";
export type ExampleVerdict = "good" | "bad";

export interface ChannelExample {
  id: number;
  channel: string;
  kind: ExampleKind;
  verdict: ExampleVerdict;
  content: string;
  note: string;
  ideaId: number | null;
  episodeId: number | null;
  updatedAt: Date;
}

interface ExampleRow {
  id: number;
  channel: string;
  kind: ExampleKind;
  verdict: ExampleVerdict;
  content: string;
  note: string;
  idea_id: number | null;
  episode_id: number | null;
  updated_at: Date;
}

const COLUMNS = "id, channel, kind, verdict, content, note, idea_id, episode_id, updated_at";
export const EXAMPLE_NOTE_MAX = 300;
const CONTENT_MAX = 4000;
/** 요청 하나에 넣는 사례 수(판정마다, 최근 것부터). */
export const PROMPT_EXAMPLES = 3;

const toExample = (row: ExampleRow): ChannelExample => ({
  id: row.id,
  channel: row.channel,
  kind: row.kind,
  verdict: row.verdict,
  content: row.content,
  note: row.note,
  ideaId: row.idea_id,
  episodeId: row.episode_id,
  updatedAt: row.updated_at,
});

export function isExampleVerdict(value: unknown): value is ExampleVerdict {
  return value === "good" || value === "bad";
}

/** 기획안 사본: 제목·훅·목차(+ Suno 스타일). */
export function ideaContent(idea: { title: string; hook: string; outline: string; musicStyle?: string | null }): string {
  return [
    `제목: ${idea.title}`,
    ...(idea.hook ? [`훅: ${idea.hook}`] : []),
    "목차:",
    idea.outline,
    ...(idea.musicStyle ? [`Suno 스타일: ${idea.musicStyle}`] : []),
  ].join("\n");
}

/** 대본 사본: 제목 + 장면별 내레이션. */
export function scriptContent(script: { title: string; scenes: { narration: string }[] }): string {
  return [
    `제목: ${script.title}`,
    "내레이션(장면 순서):",
    ...script.scenes.map((scene, i) => `${i + 1}. ${scene.narration}`),
  ].join("\n");
}

function checkNote(note: string): string {
  const text = note.trim();
  if (text.length > EXAMPLE_NOTE_MAX) throw new RangeError(`메모는 ${EXAMPLE_NOTE_MAX}자 이내로 쓰세요.`);
  return text;
}

async function upsert(
  source: { column: "idea_id" | "episode_id"; id: number },
  fields: { channel: string; kind: ExampleKind; verdict: ExampleVerdict; content: string; note: string },
): Promise<ChannelExample> {
  const [row] = await query<ExampleRow>(
    `insert into channel_examples (channel, kind, verdict, content, note, ${source.column})
      values ($1, $2, $3, $4, $5, $6)
      on conflict (${source.column}) where ${source.column} is not null
      do update set verdict = excluded.verdict, content = excluded.content, note = excluded.note, updated_at = now()
      returning ${COLUMNS}`,
    [fields.channel, fields.kind, fields.verdict, fields.content.slice(0, CONTENT_MAX), fields.note, source.id],
  );
  return toExample(row);
}

/** 추천 기획안을 참고 사례로 저장(이미 있으면 바꾼다). */
export async function saveIdeaExample(ideaId: number, verdict: ExampleVerdict, note: string): Promise<ChannelExample> {
  const [idea] = await query<{ channel: string; title: string; hook: string; outline: string; music_style: string | null }>(
    "select channel, title, hook, outline, music_style from ideas where id = $1",
    [ideaId],
  );
  if (!idea) throw new RangeError("기획안을 찾을 수 없습니다.");
  return upsert(
    { column: "idea_id", id: ideaId },
    {
      channel: idea.channel,
      kind: "idea",
      verdict,
      content: ideaContent({ ...idea, hook: idea.channel === "music" ? "" : idea.hook, musicStyle: idea.music_style }),
      note: checkNote(note),
    },
  );
}

/** 쇼츠의 지금 대본을 참고 사례로 저장(이미 있으면 지금 대본으로 바꾼다). */
export async function saveScriptExample(episodeId: number, verdict: ExampleVerdict, note: string): Promise<ChannelExample> {
  const [episode] = await query<{ channel: string }>("select channel from episodes where id = $1", [episodeId]);
  if (!episode) throw new RangeError("쇼츠를 찾을 수 없습니다.");
  const script = await latestScript(episodeId);
  if (!script) throw new RangeError("저장할 대본이 없습니다.");
  return upsert(
    { column: "episode_id", id: episodeId },
    { channel: episode.channel, kind: "script", verdict, content: scriptContent(script), note: checkNote(note) },
  );
}

export async function listExamples(channel: string): Promise<ChannelExample[]> {
  const rows = await query<ExampleRow>(
    `select ${COLUMNS} from channel_examples where channel = $1 order by updated_at desc, id desc`,
    [channel],
  );
  return rows.map(toExample);
}

export async function getEpisodeExample(episodeId: number): Promise<ChannelExample | null> {
  const [row] = await query<ExampleRow>(`select ${COLUMNS} from channel_examples where episode_id = $1`, [episodeId]);
  return row ? toExample(row) : null;
}

export async function deleteExample(id: number): Promise<void> {
  await query("delete from channel_examples where id = $1", [id]);
}

/** 요청에 넣을 사례: 판정마다 최근 PROMPT_EXAMPLES 개. */
export async function promptExamples(channel: string, kind: ExampleKind): Promise<Record<ExampleVerdict, ChannelExample[]>> {
  const rows = await query<ExampleRow>(
    `select ${COLUMNS} from (
        select *, row_number() over (partition by verdict order by updated_at desc, id desc) as n
          from channel_examples where channel = $1 and kind = $2
      ) ranked where n <= $3 order by verdict, n`,
    [channel, kind, PROMPT_EXAMPLES],
  );
  const examples = rows.map(toExample);
  return { good: examples.filter((e) => e.verdict === "good"), bad: examples.filter((e) => e.verdict === "bad") };
}

/** 사용자 메시지에 붙일 참고 사례 블록(없으면 빈 배열). what: "기획안" / "대본". */
export function exampleLines(examples: Record<ExampleVerdict, ChannelExample[]>, what: string): string[] {
  if (!examples.good.length && !examples.bad.length) return [];
  const block = (example: ChannelExample, label: string, noteLabel: string) => [
    "",
    `[${label}]${example.note ? ` ${noteLabel}: ${example.note}` : ""}`,
    example.content,
  ];
  return [
    "",
    `이 채널에서 사용자가 직접 고른 참고 ${what}. 좋은 예의 말투·흐름·${what === "노래 시나리오" ? "" : "재치·"}구성을 참고하되 내용을 베끼지 말고, 피할 예의 문제는 되풀이하지 않는다.`,
    ...examples.good.flatMap((example, i) => block(example, `좋은 예 ${i + 1}`, "좋은 점")),
    ...examples.bad.flatMap((example, i) => block(example, `피할 예 ${i + 1}`, "피할 점")),
  ];
}
