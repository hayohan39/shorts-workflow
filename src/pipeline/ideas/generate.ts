import type Anthropic from "@anthropic-ai/sdk";
import type { NewIdea } from "@/pipeline/ideas/store";
import { roundCost } from "@/pipeline/script/pricing";
import { modelProfile } from "@/pipeline/script/model";
import { DEFAULT_LENGTH_RANGE, guideSeconds, targetOptions, type LengthRange } from "@/pipeline/script/schema";
import { SUNO_PROMPT_MAX, sunoPrompt } from "@/pipeline/music/suno";
import type { SendMessage } from "@/pipeline/script/generate";

// 채널 추천: 카테고리마다 쇼츠 거리 하나씩 기획안(${music ? "제목·목차" : "제목·훅·목차"}·길이)을 받는다.
// 근거 조사와 대본은 사람이 고른 기획안에만 한다(script 단계). 여기서는 주제가 사실인지 가볍게만 확인한다.
//   - 고정 지시(시스템 프롬프트) + 화면에서 고친 채널·카테고리 프롬프트(사용자 메시지)
//   - submit_ideas(strict 스키마)로 제출받고, 카테고리가 빠지거나 겹치면 한 번 고치게 한다.
//   - 음악형(하박)은 같은 흐름에 지시만 다르다: Suno 로 만들 노래 시나리오 + Suno 스타일 태그(style).

const TOOL_NAME = "submit_ideas";
const MAX_ROUNDS = 6;
const MAX_SEARCHES = 5;
/** ideas.music_style 열의 한도. */
const MUSIC_STYLE_MAX = 300;

export const IDEAS_SYSTEM_PROMPT = `당신은 한국어 유튜브 쇼츠 채널의 기획자다. 사용자 메시지의 채널 설명과 카테고리별 요청에 맞춰 카테고리마다 쇼츠 거리 하나씩 기획안을 만들고, submit_ideas 도구로 제출한다. 제출이 이 작업의 결과물이다.

- 웹 검색은 주제의 사실 여부와 요즘의 관심을 확인할 때만 짧게 쓴다. 자세한 근거 조사는 나중에 대본 단계에서 한다.
- 거짓만 아니면 된다. 근거 수준을 따지느라 주제를 좁히지 말고, 시청자가 "어, 진짜?" 하고 끝까지 볼 만한 각도(의외의 사실·반전·일상과의 연결)를 고른다.
- 한 편은 질문 하나에 답 하나다. 여러 성분·사례를 나란히 소개하거나, 이름의 유래·하루 일과처럼 사실을 늘어놓게 되는 주제는 고르지 않는다. 그 분야를 모르는 사람도 겪어 봤거나 "진짜?" 할 만하고, 끝에 기억하거나 써먹을 것이 하나 남는 주제를 고른다. 답이 뻔한 질문은 피한다.
- title: 유튜브 제목, 40자 이내. 호기심이 생기되 과장하지 않는다.
- hook: 영상 첫 2초에 시청자에게 던지는 질문 한 문장. 물음표로 끝난다.
- outline: 목차 3~5줄, 줄마다 한 문장. 훅의 궁금증 → 전개 → 답·반전 → 마무리로 이어지는 하나의 이야기 순서로 쓴다(따로 노는 사실 나열 금지). 앞 줄을 이어받아 자연스럽게 읽히게 한다.
- 모든 글은 맞춤법·띄어쓰기를 지킨 자연스러운 한국어로 쓴다. 검색 결과의 번역투를 그대로 옮기지 않고, 오탈자가 없는지 제출 전에 다시 읽는다.
- target_seconds: 내용 양에 맞는 영상 길이(초). 사용자 메시지의 기본 길이 근처로 고르고, 영상은 절대 1분을 넘지 않는다.
- reason: 왜 이 주제가 좋은지 한 문장.
- "최근 주제"와 같거나 비슷한 주제는 고르지 않는다. 한 편에 메시지 하나. 단정·과장·의학적 조언처럼 들리는 표현은 피한다.`;

export const MUSIC_IDEAS_SYSTEM_PROMPT = `당신은 한국어 유튜브 쇼츠 음악 채널의 기획자다. 사용자가 Suno 로 노래를 만들 수 있게, 사용자 메시지의 채널 설명과 카테고리별 요청에 맞춰 카테고리마다 노래 시나리오 하나씩 만들고 submit_ideas 도구로 제출한다. 제출이 이 작업의 결과물이다.

- 시나리오: 누구나 겪는 일상 장면에서 말을 꽤 많이 해야 하는 상황(주문·문의·예약·부탁·설명 등)을 랩이나 노래로 바꾼다. 가사·구성은 Suno 가 쓰므로 대략의 아이디어·느낌·명확한 상황만 준다.
- 느낌(장르·분위기)은 기획안마다 그 상황에 어울리게 새로 고른다. 늘 같은 느낌(예: 매번 chill 랩)으로 하지 않고, 이번에 내는 기획안끼리도 겹치지 않게 한다.
  예: 바쁜 점심 키오스크 주문 → 빠르고 급한 붐뱁 랩 / 중식당 단체 예약 → 신나는 트로트풍 / 미용실에서 원하는 머리 설명 → 느긋한 R&B / 관리사무소 민원 → 비장한 록 발라드.
- 웹 검색은 요즘 유행하는 메뉴·밈을 확인할 때만 짧게 쓴다.
- title: 쇼츠 제목, 40자 이내. 상황이 바로 드러나게 쓴다.
- outline: Suno 노래 설명 칸에 붙여 넣을 프롬프트 1~2문장. 명확한 상황(누가 어디서 무엇을), 주문이면 정확한 메뉴·개수·옵션, 그 밖에는 정확한 상황(인원·날짜·요청 사항 등), 랩인지 노래인지(예: 한국어 랩, 한국어 노래)만 담는다. 장르·분위기는 style 에 쓰고 outline 에서 되풀이하지 않는다. 줄거리·장면 순서·가사는 쓰지 않는다.
  길이는 outline에 쓰지 않는다. 앱이 뒤에 "느낌: <style>", "길이: 약 <target_seconds>초"를 붙인 글 전체가 공백 포함 ${SUNO_PROMPT_MAX}자 이내여야 한다.
  예: outline "카페 키오스크 앞에서 아이스 아메리카노 그란데 얼음 반·샷 추가와 초코쿠키 하나를 주문하는 한국어 랩."
      style "fast boom bap rap"
- style: 이 상황에 어울리는 장르·분위기 2~4단어(영어, 예: "fast boom bap rap", "upbeat trot pop", "smooth R&B", "dramatic rock ballad"). Suno 프롬프트 끝에 "느낌: …" 으로 붙는다. 템포·악기·보컬까지 정하지 않는다. 실존 가수·곡 이름은 넣지 않는다.
- target_seconds: Suno에 요청할 노래 길이(초). 사용자 메시지에서 지정한 길이를 지킨다. 선택지가 여러 개면 상황에 맞게 고른다. 해당 길이에 담을 수 있게 상황과 요청 사항의 분량을 조절한다.
- reason: 이 상황을 추천하는 이유를 한 문장으로 쓴다.
- "최근 주제"와 같거나 비슷한 상황은 고르지 않는다. 실존 가수·곡을 흉내 내지 않고, 가게나 사람을 비방하지 않는다.
- 모든 글은 맞춤법·띄어쓰기를 지킨 자연스러운 한국어로 쓴다(style 만 영어). 제출 전에 오탈자를 다시 읽는다.`;

export interface IdeaRequest {
  /** 채널 공통 프롬프트(화면에서 고친 값). */
  channelPrompt: string;
  categories: { name: string; prompt: string }[];
  /** null = 자동(주제에 맞게) */
  defaultSeconds: number | null;
  /** 채널 길이 범위 */
  lengthRange?: LengthRange;
  recentTopics: string[];
  /** 음악형 채널(하박): Suno 노래 시나리오 + 스타일 태그. */
  music?: boolean;
  /** 사용자가 고른 참고 기획안(좋은 예·피할 예) 블록. examples.ts 의 exampleLines. */
  examples?: string[];
  /** 요즘 관심사와 지난 성과 블록. trends/store.ts 의 signalLines. */
  signals?: string[];
}

export interface GeneratedIdeas {
  ideas: NewIdea[];
  model: string;
  webSearches: number;
  /** 대략의 비용(USD). 단가를 모르는 모델이면 null. */
  costUsd: number | null;
}

export class IdeaGenerationError extends Error {
  costUsd: number | null = null;
  constructor(message: string) {
    super(message);
    this.name = "IdeaGenerationError";
  }
}

interface Submission {
  ideas: {
    category: string;
    title: string;
    hook?: string;
    outline: string[];
    target_seconds: number;
    reason: string;
    /** 음악형만 */
    style?: string;
  }[];
}

/** 하박은 고정 길이를 그대로 Suno에 요청하고, 자동일 때만 적정 길이 안팎에서 고른다. */
function ideaSeconds(request: IdeaRequest): number[] {
  const range = request.lengthRange ?? DEFAULT_LENGTH_RANGE;
  if (!request.music) return targetOptions(range);
  if (request.defaultSeconds !== null) return [request.defaultSeconds];
  const [min, max] = guideSeconds(range);
  return targetOptions({ ...range, min, max });
}

export function buildIdeasPrompt(request: IdeaRequest): string {
  const range = request.lengthRange ?? DEFAULT_LENGTH_RANGE;
  return [
    "채널:",
    request.channelPrompt,
    "",
    `기본 길이: ${request.defaultSeconds === null ? `주제에 맞게(핵심만, 보통 ${range.target}초 안팎)` : `${request.defaultSeconds}초`} (고를 수 있는 길이: ${ideaSeconds(request).join("·")}초)`,
    "",
    `카테고리별 요청(카테고리마다 기획안 하나씩, 모두 ${request.categories.length}개):`,
    ...request.categories.map((category) => `- [${category.name}] ${category.prompt}`),
    "",
    "최근 주제(겹치지 말 것):",
    ...(request.recentTopics.length ? request.recentTopics.map((topic) => `- ${topic}`) : ["- (없음)"]),
    ...(request.examples ?? []),
    ...(request.signals ?? []),
  ].join("\n");
}

function submitTool(categories: string[], music: boolean | undefined, seconds: number[]): Anthropic.Beta.Messages.BetaTool {
  const field = music ? "style" : "hook";
  return {
    name: TOOL_NAME,
    description: "카테고리마다 하나씩 만든 쇼츠 기획안을 제출한다. 반드시 이 도구로 제출해야 작업이 끝난다.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        ideas: {
          type: "array",
          items: {
            type: "object",
            properties: {
              category: { type: "string", enum: categories },
              title: { type: "string" },
              [field]: { type: "string" },
              outline: { type: "array", items: { type: "string" } },
              target_seconds: { type: "integer", enum: seconds },
              reason: { type: "string" },
            },
            required: ["category", "title", field, "outline", "target_seconds", "reason"],
            additionalProperties: false,
          },
        },
      },
      required: ["ideas"],
      additionalProperties: false,
    },
  };
}

/** 카테고리마다 정확히 하나, 빈 칸 없이. 고칠 것을 돌려준다. */
export function checkIdeas(submission: Submission, categories: string[], music = false): string[] {
  const problems: string[] = [];
  const seen = submission.ideas.map((idea) => idea.category);
  for (const name of categories) {
    const count = seen.filter((category) => category === name).length;
    if (count !== 1) problems.push(`[${name}] 기획안이 ${count}개다. 카테고리마다 정확히 하나씩 낸다.`);
  }
  submission.ideas.forEach((idea, index) => {
    if (!idea.title.trim() || (!music && !idea.hook?.trim()) || !idea.outline.some((line) => line.trim())) {
      problems.push(`${index + 1}번째 기획안에 ${music ? "제목·목차" : "제목·훅·목차"} 중 빈 것이 있다.`);
    }
    if (!music) return;
    const prompt = sunoPrompt(idea.outline.join("\n"), idea.style, idea.target_seconds);
    if (prompt.length > SUNO_PROMPT_MAX) {
      problems.push(
        `${index + 1}번째 Suno 프롬프트(outline + 느낌 style + 길이)가 ${prompt.length}자다. ${SUNO_PROMPT_MAX}자 이내로 줄인다.`,
      );
    }
  });
  return problems;
}

const toNewIdea = (idea: Submission["ideas"][number]): NewIdea => ({
  category: idea.category,
  title: idea.title.trim(),
  hook: idea.hook?.trim() ?? "",
  outline: idea.outline
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n"),
  reason: idea.reason.trim(),
  targetSeconds: idea.target_seconds,
  musicStyle: idea.style?.trim().slice(0, MUSIC_STYLE_MAX) || null,
});

export async function generateIdeas(
  request: IdeaRequest,
  options: { model: string; send: SendMessage; onProgress?: (text: string) => Promise<void> },
): Promise<GeneratedIdeas> {
  if (!request.categories.length) throw new IdeaGenerationError("카테고리가 없습니다.");
  const progress = options.onProgress ?? (async () => {});
  const names = request.categories.map((category) => category.name);
  const profile = modelProfile(options.model);
  const base = {
    model: options.model,
    // 생각(thinking) 토큰도 이 한도에 들어간다(Haiku 5.5 는 기본으로 생각을 켠다). 넉넉히 둔다 — 한도는 상한일 뿐, 쓴 만큼만 낸다.
    max_tokens: 32_000,
    system: request.music ? MUSIC_IDEAS_SYSTEM_PROMPT : IDEAS_SYSTEM_PROMPT,
    tools: [{ type: profile.webSearch, name: "web_search" as const, max_uses: MAX_SEARCHES }, submitTool(names, request.music, ideaSeconds(request))],
  };
  const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [{ role: "user", content: buildIdeasPrompt(request) }];
  let costUsd: number | null = 0;
  let webSearches = 0;
  let corrected = false;
  let reminded = false;
  const fail = (message: string) => {
    const error = new IdeaGenerationError(message);
    error.costUsd = costUsd;
    return error;
  };

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const response = await options.send({ ...base, messages } as Parameters<SendMessage>[0]);
    const cost = roundCost(response.model, response.usage);
    costUsd = costUsd === null || cost === null ? null : costUsd + cost;
    webSearches += response.usage.server_tool_use?.web_search_requests ?? 0;
    if (response.stop_reason === "refusal") throw fail("추천 생성이 거절되었습니다. 프롬프트 표현을 바꿔 다시 시도하세요.");
    if (response.stop_reason === "max_tokens") throw fail("응답이 길이 한도에 걸려 추천이 완성되지 않았습니다.");
    messages.push({ role: "assistant", content: response.content });
    if (response.stop_reason === "pause_turn") {
      await progress(`주제 확인 중 · 웹 검색 ${webSearches}회`);
      continue;
    }

    const call = response.content.find(
      (block): block is Anthropic.Beta.Messages.BetaToolUseBlock => block.type === "tool_use" && block.name === TOOL_NAME,
    );
    if (!call) {
      if (reminded) throw fail("Claude 가 기획안을 제출하지 않고 끝냈습니다.");
      reminded = true;
      messages.push({ role: "user", content: "submit_ideas 도구로 기획안을 제출하라." });
      continue;
    }
    const submission = call.input as Submission;
    const problems = checkIdeas(submission, names, request.music);
    if (problems.length && !corrected) {
      corrected = true;
      await progress("기획안 형식 고치는 중");
      messages.push({
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: call.id,
            is_error: true,
            content: `다음을 고쳐 submit_ideas 로 다시 제출하라:\n${problems.map((p) => `- ${p}`).join("\n")}`,
          },
        ],
      });
      continue;
    }
    if (problems.length) throw fail(`기획안 형식 오류: ${problems.join(" / ")}`);
    return { ideas: submission.ideas.map(toNewIdea), model: response.model, webSearches, costUsd };
  }
  throw fail(`추천 생성이 ${MAX_ROUNDS}번 안에 끝나지 않았습니다.`);
}
