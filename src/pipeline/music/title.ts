import type Anthropic from "@anthropic-ai/sdk";
import { guidanceLines } from "@/pipeline/music/guidance";
import type { SendMessage } from "@/pipeline/script/generate";
import { roundCost } from "@/pipeline/script/pricing";

// 하박 곡 제목·컨셉 짓기: 붙여 넣은 가사(와 음원 파일 이름·길이)를 보고 Claude 가 유머 있고 재치 있게 쓴다.
// 가사 맞추기(align) 단계에서 같이 돈다(Claude 1회, $0.01 미만). 컨셉은 이미지 프롬프트의 재료가 된다.
// Claude 는 소리를 듣지 못한다: 가사·파일 이름·길이만 보고 쓴다.

const TOOL_NAME = "submit_song";
const MAX_ROUNDS = 3;
export const SONG_TITLE_MAX = 40;
export const SONG_CONCEPT_MAX = 400;

export const SONG_TITLE_SYSTEM = `너는 유튜브 쇼츠 음악 채널 "하박"의 작명 담당이다. 사용자가 직접 만든 노래의 가사를 보고 곡 제목과 컨셉을 한국어로 쓴다.
결과는 submit_song 도구로 제출한다. 그 제출이 이 작업의 결과다.

- title: 쇼츠 목록에서 눈이 멈추게, 유머 있고 재치 있게. 가사의 핵심 장면·말장난·반전을 살린다. ${SONG_TITLE_MAX}자 이내, 이모지는 0~1개, 따옴표·해시태그·"쇼츠" 같은 말은 넣지 않는다.
- concept: 2~3문장. 곡의 분위기와 장르 느낌, 가사 속 이야기가 어떻게 흘러가는지를 구체적으로. ${SONG_CONCEPT_MAX}자 이내. 이 글을 재료로 서로 다른 장면 이미지를 여러 장 만들기 때문에, 한 장소·한 자세로 묶지 말고 가사에 나오는 여러 순간(장소·행동·소품)을 살린다.
- 가사에 없는 사실(실존 인물·브랜드·사건)을 지어내지 않는다. 가사에 실존 인물·브랜드가 나오면 일반적인 말로 바꿔 쓴다.
- 파일 이름은 참고만 한다(자동으로 붙은 이름일 수 있다).
- "채널 지침"·"이번 곡 제작 방향"이 있으면 따른다. 단 위의 길이·형식 규칙과 실존 인물·브랜드 규칙은 지킨다.`;

export interface SongTitleRequest {
  lyrics: string;
  fileName: string;
  durationSeconds: number;
  /** 채널 지침(채널 설정, 모든 곡 공통) */
  guide?: string;
  /** 이번 곡 제작 방향(가사 탭) */
  direction?: string;
}

export interface SongTitle {
  title: string;
  concept: string;
  model: string;
  costUsd: number | null;
}

export function buildSongTitleMessage(request: SongTitleRequest): string {
  return [
    `파일 이름: ${request.fileName}`,
    `길이: ${Math.floor(request.durationSeconds / 60)}분 ${Math.round(request.durationSeconds % 60)}초`,
    ...guidanceLines(request, { guide: "채널 지침", direction: "이번 곡 제작 방향" }),
    "",
    "가사:",
    request.lyrics.trim(),
  ].join("\n");
}

const submitTool: Anthropic.Beta.Messages.BetaTool = {
  name: TOOL_NAME,
  description: "곡 제목과 컨셉을 제출한다. 반드시 이 도구로 제출한다.",
  strict: true,
  input_schema: {
    type: "object",
    properties: { title: { type: "string" }, concept: { type: "string" } },
    required: ["title", "concept"],
    additionalProperties: false,
  },
};

export function checkSongTitle(input: { title: string; concept: string }): string[] {
  const problems: string[] = [];
  const title = input.title.trim();
  const concept = input.concept.trim();
  if (!title) problems.push("title 이 비어 있습니다.");
  if ([...title].length > SONG_TITLE_MAX) problems.push(`title 을 ${SONG_TITLE_MAX}자 이내로 줄이세요(${[...title].length}자).`);
  if (!concept) problems.push("concept 가 비어 있습니다.");
  if ([...concept].length > SONG_CONCEPT_MAX) problems.push(`concept 를 ${SONG_CONCEPT_MAX}자 이내로 줄이세요.`);
  return problems;
}

export async function writeSongTitle(
  request: SongTitleRequest,
  options: { model: string; send: SendMessage },
): Promise<SongTitle> {
  const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [{ role: "user", content: buildSongTitleMessage(request) }];
  let costUsd: number | null = 0;
  let corrected = false;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const response = await options.send({
      model: options.model,
      // 생각(thinking) 토큰도 이 한도에 들어간다(Haiku 5.5 는 기본으로 생각을 켠다). 넉넉히 둔다 — 한도는 상한일 뿐, 쓴 만큼만 낸다.
      max_tokens: 8_000,
      system: SONG_TITLE_SYSTEM,
      tools: [submitTool],
      messages,
    } as Parameters<SendMessage>[0]);
    const cost = roundCost(response.model, response.usage);
    costUsd = costUsd === null || cost === null ? null : costUsd + cost;
    if (response.stop_reason === "refusal") throw new Error("제목 짓기가 거절되었습니다.");
    messages.push({ role: "assistant", content: response.content });
    const call = response.content.find(
      (block): block is Anthropic.Beta.Messages.BetaToolUseBlock => block.type === "tool_use" && block.name === TOOL_NAME,
    );
    if (!call) {
      messages.push({ role: "user", content: "submit_song 도구로 지금 제출하세요." });
      continue;
    }
    const input = call.input as { title: string; concept: string };
    const problems = checkSongTitle(input);
    if (problems.length && !corrected) {
      corrected = true;
      messages.push({
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: call.id,
            is_error: true,
            content: `고쳐서 다시 제출하세요:\n- ${problems.join("\n- ")}`,
          },
        ],
      });
      continue;
    }
    if (problems.length) throw new Error(`제목 형식 오류: ${problems.join(" / ")}`);
    return { title: input.title.trim(), concept: input.concept.trim(), model: response.model, costUsd };
  }
  throw new Error(`제목을 ${MAX_ROUNDS}번 안에 받지 못했습니다.`);
}
