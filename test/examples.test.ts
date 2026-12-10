import type Anthropic from "@anthropic-ai/sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exampleLines, ideaContent, scriptContent, type ChannelExample } from "@/pipeline/examples";
import type { SendMessage } from "@/pipeline/script/generate";
import { createMigratedSchema, testDatabaseUrl } from "./helpers/db";
import { validSubmission } from "./helpers/script";

const example = (verdict: "good" | "bad", content: string, note = ""): ChannelExample => ({
  id: 1,
  channel: "raccoon",
  kind: "script",
  verdict,
  content,
  note,
  ideaId: null,
  episodeId: null,
  updatedAt: new Date(),
});

describe("참고 사례 블록", () => {
  it("없으면 빈 배열, 있으면 좋은 예·피할 예를 메모와 함께", () => {
    expect(exampleLines({ good: [], bad: [] }, "대본")).toEqual([]);
    const text = exampleLines(
      { good: [example("good", "좋은 대본", "흐름이 자연스러움")], bad: [example("bad", "나쁜 대본")] },
      "대본",
    ).join("\n");
    expect(text).toContain("참고 대본");
    expect(text).toContain("내용을 베끼지 말고");
    expect(text).toContain("[좋은 예 1] 좋은 점: 흐름이 자연스러움\n좋은 대본");
    expect(text).toContain("[피할 예 1]\n나쁜 대본");
  });

  it("사본 형식: 기획안은 제목·훅·목차(+Suno 스타일), 대본은 제목·장면별 내레이션", () => {
    expect(ideaContent({ title: "T", hook: "H?", outline: "a\nb", musicStyle: "lo-fi" })).toBe(
      "제목: T\n훅: H?\n목차:\na\nb\nSuno 스타일: lo-fi",
    );
    expect(scriptContent({ title: "T", scenes: [{ narration: "하나" }, { narration: "둘" }] })).toBe(
      "제목: T\n내레이션(장면 순서):\n1. 하나\n2. 둘",
    );
  });
});

const reply = (name: string, input: unknown) =>
  ({
    id: "m",
    type: "message",
    role: "assistant",
    model: "claude-haiku-5-5",
    stop_reason: "tool_use",
    content: [{ type: "tool_use", id: "tu", name, input }],
    usage: { input_tokens: 10, output_tokens: 5 },
  }) as unknown as Anthropic.Beta.Messages.BetaMessage;

describe.skipIf(!testDatabaseUrl)("참고 사례 (실제 DB)", () => {
  let drop: () => Promise<void>;

  beforeAll(async () => {
    const schema = await createMigratedSchema("examples");
    drop = schema.drop;
    process.env.DATABASE_URL = schema.url;
  });

  afterAll(async () => {
    const { getPool } = await import("@/lib/db");
    await getPool().end();
    await drop();
  });

  it("기획안을 좋은 예·피할 예로 저장하고(다시 누르면 바꿈), 다음 추천 요청에 판정마다 최근 3개만 넣는다", async () => {
    const { query } = await import("@/lib/db");
    const ex = await import("@/pipeline/examples");
    const store = await import("@/pipeline/ideas/store");
    const { runIdeaRun } = await import("@/pipeline/ideas/run");
    const ids = (
      await query<{ id: number }>(
        `insert into ideas (channel, title, hook, outline, target_seconds)
          select 'raccoon', '기획 ' || n, '훅 ' || n || '?', '목차 ' || n, 30 from generate_series(1, 5) n returning id`,
      )
    ).map((row) => row.id);
    await ex.saveIdeaExample(ids[0], "bad", "처음엔 별로");
    const changed = await ex.saveIdeaExample(ids[0], "good", " 훅이 궁금함 ");
    expect(changed).toMatchObject({ verdict: "good", note: "훅이 궁금함", kind: "idea", ideaId: ids[0] });
    expect(changed.content).toBe("제목: 기획 1\n훅: 훅 1?\n목차:\n목차 1");
    for (const id of ids.slice(1)) await ex.saveIdeaExample(id, "good", "");
    await ex.saveIdeaExample(ids[4], "bad", "목차가 따로 놂");
    expect(await ex.listExamples("raccoon")).toHaveLength(5);
    await expect(ex.saveIdeaExample(ids[1], "good", "가".repeat(301))).rejects.toThrow("300자");
    await expect(ex.saveIdeaExample(999999, "good", "")).rejects.toThrow("찾을 수 없습니다");

    const picked = await ex.promptExamples("raccoon", "idea");
    expect(picked.good.map((e) => e.content.split("\n")[0])).toEqual(["제목: 기획 4", "제목: 기획 3", "제목: 기획 2"]);
    expect(picked.bad.map((e) => e.note)).toEqual(["목차가 따로 놂"]);

    const run = await store.requestIdeaRun("raccoon", "manual");
    const categories = (await store.listCategories("raccoon")).map((c) => c.name);
    const prompts: string[] = [];
    const send: SendMessage = async (params) => {
      prompts.push(String(params.messages[0].content));
      return reply("submit_ideas", {
        ideas: categories.map((category) => ({
          category,
          title: category,
          hook: "?",
          outline: ["a"],
          target_seconds: 30,
          reason: "r",
        })),
      });
    };
    await runIdeaRun(run.id, { send });
    expect(prompts[0]).toContain("참고 기획안");
    expect(prompts[0]).toContain("[피할 예 1] 피할 점: 목차가 따로 놂");
    expect(prompts[0]).not.toContain("제목: 기획 1\n");

    const [first] = await ex.listExamples("raccoon");
    await ex.deleteExample(first.id);
    expect(await ex.listExamples("raccoon")).toHaveLength(4);
  });

  it("쇼츠의 지금 대본을 사례로 저장하고, 다음 대본 요청에 넣는다", async () => {
    const { createEpisode, getEpisode, deleteEpisode } = await import("@/pipeline/episodes");
    const { runScriptStep } = await import("@/pipeline/steps/script");
    const ex = await import("@/pipeline/examples");
    const episode = await createEpisode({ topic: "세라마이드", outline: "", channel: "raccoon" });
    await expect(ex.saveScriptExample(episode.id, "good", "")).rejects.toThrow("저장할 대본이 없습니다");
    const prompts: string[] = [];
    const send: SendMessage = async (params) => {
      prompts.push(String(params.messages[0].content));
      return reply("submit_script", validSubmission());
    };
    await runScriptStep((await getEpisode(episode.id))!, { send });
    const saved = await ex.saveScriptExample(episode.id, "bad", "장면마다 끊김");
    expect(saved.content).toMatch(/^제목: .+\n내레이션\(장면 순서\):\n1\. /);
    expect(await ex.getEpisodeExample(episode.id)).toMatchObject({ id: saved.id, verdict: "bad" });

    const next = await createEpisode({ topic: "판테놀", outline: "", channel: "raccoon" });
    await runScriptStep((await getEpisode(next.id))!, { send });
    expect(prompts[1]).toContain("참고 대본");
    expect(prompts[1]).toContain("[피할 예 1] 피할 점: 장면마다 끊김");
    // 다른 채널에는 들어가지 않는다
    const bird = await createEpisode({ topic: "참새", outline: "", channel: "saesae", route: "ai" });
    await runScriptStep((await getEpisode(bird.id))!, { send });
    expect(prompts[2]).not.toContain("참고 대본");

    // 쇼츠를 지워도 사례(사본)는 남는다
    await deleteEpisode(episode.id);
    expect((await ex.listExamples("raccoon")).find((e) => e.id === saved.id)).toMatchObject({ episodeId: null });
  });
});
