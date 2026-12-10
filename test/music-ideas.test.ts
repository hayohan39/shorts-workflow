import type Anthropic from "@anthropic-ai/sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildIdeasPrompt, generateIdeas, MUSIC_IDEAS_SYSTEM_PROMPT, type IdeaRequest } from "@/pipeline/ideas/generate";
import { musicEpisodeFromIdea } from "@/pipeline/music/from-idea";
import { DIRECTION_MAX } from "@/pipeline/script/schema";
import type { SendMessage } from "@/pipeline/script/generate";
import { createMigratedSchema, testDatabaseUrl } from "./helpers/db";

type Message = Anthropic.Beta.Messages.BetaMessage;
type Params = Parameters<SendMessage>[0];

const CATEGORIES = ["주문 랩", "문의·예약 랩", "일상 말하기 송"];
const STYLE = "chill lo-fi hip hop, laid-back korean rap, 90 bpm, male vocal";

const song = (category: string) => ({
  category,
  title: `${category} 한 판`,
  hook: "빅맥세트 하나 제로콜라로",
  outline: ["키오스크 앞에서 시작", "메뉴를 줄줄이 말한다", "마지막에 맥플러리 추가"],
  target_seconds: 45,
  reason: "누구나 해 본 주문",
  style: ` ${STYLE} `,
});

function fake() {
  const calls: Params[] = [];
  const send: SendMessage = async (params) => {
    calls.push(structuredClone(params));
    return {
      id: "m",
      type: "message",
      role: "assistant",
      model: "claude-haiku-5-5",
      stop_reason: "tool_use",
      content: [{ type: "tool_use", id: "tu_1", name: "submit_ideas", input: { ideas: CATEGORIES.map(song) } }],
      usage: { input_tokens: 1_000, output_tokens: 500 },
    } as unknown as Message;
  };
  return { send, calls };
}

const request: IdeaRequest = {
  channelPrompt: '채널 "하박"',
  categories: CATEGORIES.map((name) => ({ name, prompt: `${name} 요청` })),
  defaultSeconds: null,
  recentTopics: [],
  music: true,
};

describe("하박 추천 (Suno 노래 시나리오)", () => {
  it("음악형 지시와 style(Suno 스타일 태그)이 있는 제출 도구로 받는다", async () => {
    const { send, calls } = fake();
    const result = await generateIdeas(request, { model: "claude-haiku-5-5", send });
    expect(calls[0].system).toBe(MUSIC_IDEAS_SYSTEM_PROMPT);
    const tool = (
      calls[0].tools as { name: string; input_schema?: { properties: { ideas: { items: { required: string[] } } } } }[]
    ).find((t) => t.name === "submit_ideas")!;
    expect(tool.input_schema!.properties.ideas.items.required).toContain("style");
    expect(result.ideas[0]).toMatchObject({ category: "주문 랩", hook: "빅맥세트 하나 제로콜라로", musicStyle: STYLE });
    expect(buildIdeasPrompt(request)).toContain("기본 길이: 주제에 맞게");
  });

  it("다른 채널 기획안에는 style 이 없다", async () => {
    const { send, calls } = fake();
    await generateIdeas({ ...request, music: false }, { model: "claude-haiku-5-5", send });
    const tool = (
      calls[0].tools as { name: string; input_schema?: { properties: { ideas: { items: { required: string[] } } } } }[]
    ).find((t) => t.name === "submit_ideas")!;
    expect(tool.input_schema!.properties.ideas.items.required).not.toContain("style");
  });

  it("고른 기획안 → 하박 쇼츠: 컨셉에 시나리오·킬링 라인·Suno 스타일, 제작 방향에 기획", () => {
    const fields = musicEpisodeFromIdea(
      { hook: "빅맥세트 하나 제로콜라로", musicStyle: STYLE },
      { title: " 맥도날드 주문 랩 ", outline: "키오스크 앞에서 시작\n마지막에 맥플러리 추가", direction: "느긋하게" },
    );
    expect(fields.topic).toBe(" 맥도날드 주문 랩 ");
    expect(fields.outline).toBe(
      `키오스크 앞에서 시작\n마지막에 맥플러리 추가\n\n킬링 라인: 빅맥세트 하나 제로콜라로\nSuno 스타일: ${STYLE}`,
    );
    expect(fields.scriptDirection).toBe("느긋하게\n기획: 맥도날드 주문 랩 / 킬링 라인: 빅맥세트 하나 제로콜라로");
    const long = musicEpisodeFromIdea({ hook: "h", musicStyle: null }, { title: "t", outline: "", direction: "가".repeat(600) });
    expect(long.scriptDirection).toHaveLength(DIRECTION_MAX);
    expect(long.outline).toBe("킬링 라인: h");
  });
});

describe.skipIf(!testDatabaseUrl)("하박 추천 (실제 DB)", () => {
  let drop: () => Promise<void>;

  beforeAll(async () => {
    const schema = await createMigratedSchema("musicideas");
    drop = schema.drop;
    process.env.DATABASE_URL = schema.url;
  });

  afterAll(async () => {
    const { getPool } = await import("@/lib/db");
    await getPool().end();
    await drop();
  });

  it("하박은 카테고리 3개로 시작하고, 추천 실행은 음악형 지시로 돌아 Suno 스타일을 저장한다", async () => {
    const store = await import("@/pipeline/ideas/store");
    const { runIdeaRun } = await import("@/pipeline/ideas/run");
    expect((await store.listCategories("music")).map((c) => c.name)).toEqual(CATEGORIES);

    const run = await store.requestIdeaRun("music", "manual");
    const { send, calls } = fake();
    const result = await runIdeaRun(run.id, { send });
    expect(calls[0].system).toBe(MUSIC_IDEAS_SYSTEM_PROMPT);
    expect(String(calls[0].messages[0].content)).toContain("말이 많아지는 순간");
    expect(result.ideas.map((idea) => [idea.categoryId !== null, idea.musicStyle])).toEqual(CATEGORIES.map(() => [true, STYLE]));
    expect((await store.listIdeas("music", ["new"]))[0].musicStyle).toBe(STYLE);
  });
});
