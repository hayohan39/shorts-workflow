import type Anthropic from "@anthropic-ai/sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildIdeasPrompt,
  checkIdeas,
  generateIdeas,
  MUSIC_IDEAS_SYSTEM_PROMPT,
  type IdeaRequest,
} from "@/pipeline/ideas/generate";
import { SUNO_LENGTH, sunoPrompt } from "@/pipeline/music/suno";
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
  outline: [
    "맥도날드 키오스크에서 빅맥세트 제로콜라로와 오레오 맥플러리를 주문하는 chill 한 한국어 랩.",
    "마지막에 하나 더 추가한다.",
  ],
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

  it("고른 기획안 → 하박 쇼츠: 컨셉에 Suno 프롬프트·아이디어·느낌, 제작 방향에 기획", () => {
    const fields = musicEpisodeFromIdea(
      { hook: "주문이 자꾸 바뀐다", musicStyle: "chill lo-fi hip hop" },
      { title: " 맥도날드 주문 랩 ", outline: "키오스크에서 빅맥세트 주문.\n 마지막에 맥플러리 추가.", direction: "느긋하게" },
    );
    expect(fields.topic).toBe(" 맥도날드 주문 랩 ");
    expect(fields.outline).toBe(
      `Suno 프롬프트: 키오스크에서 빅맥세트 주문. 마지막에 맥플러리 추가. 재치 포인트: 주문이 자꾸 바뀐다. 느낌: chill lo-fi hip hop. 길이: ${SUNO_LENGTH}`,
    );
    expect(fields.scriptDirection).toBe("느긋하게\n기획: 맥도날드 주문 랩 / 아이디어: 주문이 자꾸 바뀐다");
    const long = musicEpisodeFromIdea({ hook: "h", musicStyle: null }, { title: "t", outline: "", direction: "가".repeat(600) });
    expect(long.scriptDirection).toHaveLength(DIRECTION_MAX);
    expect(long.outline).toBe(`Suno 프롬프트: 재치 포인트: h. 길이: ${SUNO_LENGTH}`);
  });

  it("Suno 프롬프트(목차 + 재치 포인트 + 느낌 + 길이)가 200자를 넘으면 한 번 줄이게 한다(다른 채널은 길이를 보지 않는다)", () => {
    // 목차 114자 + ". 재치 포인트: " 10자 + hook 30자 + ". 느낌: " 6자 + style 24자 + ". 길이: 약 40초(최소 30초, 최대 1분)" 26자 = 210자
    const long = {
      ...song("주문 랩"),
      outline: ["가".repeat(80), "나".repeat(33)],
      hook: "다".repeat(30),
      style: "r".repeat(24),
    };
    const others = CATEGORIES.slice(1).map(song);
    expect(checkIdeas({ ideas: [long, ...others] }, CATEGORIES, true)).toEqual([
      "1번째 Suno 프롬프트(outline + 재치 포인트 hook + 느낌 style)가 210자다. 200자 이내로 줄인다.",
    ]);
    expect(checkIdeas({ ideas: [long, ...others] }, CATEGORIES)).toEqual([]);
  });

  it("Suno 프롬프트: 목차 줄을 잇고 재치 포인트(💡)·느낌·길이(약 40초)를 덧붙인다. 목차에 이미 있으면 다시 붙이지 않는다", () => {
    expect(SUNO_LENGTH).toBe("약 40초(최소 30초, 최대 1분)");
    expect(sunoPrompt(" 한 줄\n\n 두 줄 ")).toBe(`한 줄 두 줄. 길이: ${SUNO_LENGTH}`);
    expect(
      sunoPrompt("빵집에서 소금빵 세 개를 주문하는 chill 한 한국어 랩.", {
        hook: "마지막에 베이글로 바꾼다.",
        style: " chill boom bap ",
      }),
    ).toBe(
      `빵집에서 소금빵 세 개를 주문하는 chill 한 한국어 랩. 재치 포인트: 마지막에 베이글로 바꾼다. 느낌: chill boom bap. 길이: ${SUNO_LENGTH}`,
    );
    expect(sunoPrompt("소금빵 주문 랩", { hook: " 마지막에 바뀐다 " })).toBe(
      `소금빵 주문 랩. 재치 포인트: 마지막에 바뀐다. 길이: ${SUNO_LENGTH}`,
    );
    expect(sunoPrompt("주문 랩. 마지막에 바뀐다.", { hook: "마지막에 바뀐다.", style: null })).toBe(
      `주문 랩. 마지막에 바뀐다. 길이: ${SUNO_LENGTH}`,
    );
    expect(sunoPrompt("주문 랩.", { hook: "  ", style: "lo-fi" })).toBe(`주문 랩. 느낌: lo-fi. 길이: ${SUNO_LENGTH}`);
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
