import type Anthropic from "@anthropic-ai/sdk";
import { getChannel } from "@/pipeline/channels";
import { savePicks } from "@/pipeline/clips/picks";
import { createStoryCollection, markPoolUsed } from "@/pipeline/clips/pool";
import { getClips, type StoredClip } from "@/pipeline/clips/store";
import { createEpisode } from "@/pipeline/episodes";
import type { Idea } from "@/pipeline/ideas/store";
import { SOURCE_LABELS } from "@/pipeline/clips/types";
import { IdeaGenerationError, type GeneratedIdeas } from "@/pipeline/ideas/generate";
import { roundCost } from "@/pipeline/script/pricing";
import { modelProfile } from "@/pipeline/script/model";
import { DEFAULT_LENGTH_RANGE, fitTargetSeconds, lengthRules, targetOptions, type LengthRange } from "@/pipeline/script/schema";
import type { SendMessage } from "@/pipeline/script/generate";

// 편집형 채널(새새 열매)의 스토리 후보: 소재 풀에서 장면 순서대로 소재를 골라 이야기를 입힌 기획안 N개.
// 근거 조사와 대본은 고른 후보에만 한다(script 단계). 여기서는 사실 여부를 가볍게만 확인한다.

const TOOL_NAME = "submit_stories";
const MAX_ROUNDS = 6;
const MAX_SEARCHES = 3;
/** 하루에 받는 후보 수 */
export const STORY_COUNT = 3;

export const STORIES_SYSTEM_PROMPT = `당신은 한국어 유튜브 쇼츠 채널의 기획자다. 사용자 메시지의 채널 설명에 맞춰, 주어진 소재(영상·사진) 목록에서 장면에 쓸 소재를 골라 이야기를 입힌 스토리 후보를 만들고 submit_stories 도구로 제출한다. 제출이 이 작업의 결과물이다.

- 후보는 사용자 메시지에 적힌 개수만큼, 서로 다른 주제와 형식으로 만든다. 최근 주제와 새 종류·행동·관찰 포인트가 겹치지 않도록 고른다.
- 한 편은 질문 하나에 답 하나다. 여러 종을 나란히 소개하거나, 이름의 유래·하루 일과처럼 사실을 늘어놓게 되는 주제는 고르지 않는다. 그 분야를 모르는 사람도 겪어 봤거나 "진짜?" 할 만하고, 끝에 기억하거나 써먹을 것이 하나 남는 주제를 고른다. 답이 뻔한 질문은 피한다.
- item_ids: 장면 순서대로 고른 소재 ID. 개수는 target_seconds 의 장면 수(사용자 메시지의 표)와 정확히 같다. 한 소재는 한 후보에만 쓴다.
- 한 후보의 소재는 같은 종(또는 한 이야기로 이어지는 새들)이어야 하고, 내레이션이 화면의 새와 맞아야 한다. 새가 아닌 소재는 절대 쓰지 않는다.
- 1번 장면은 첫 2초 훅에 어울리는 눈에 띄는 소재로 고른다. 마지막 장면까지 같은 이야기 안에서 끝난다(다른 새를 새로 소개하며 끝내지 않는다).
- title: 유튜브 제목, 40자 이내. hook: 첫 2초에 던지는 질문 한 문장(물음표로 끝남). outline: 목차 3~5줄. reason: 왜 재밌는지 한 문장.
- outline 은 후보마다 관찰 다큐, 행동 비교, 육아 일지, 생존 전략, 오해 검증, 순간 포착 등 서로 다른 구성을 고른다. 장면마다 행동이나 구도가 달라지는 소재를 우선하고 검색어만으로 실제 행동을 단정하지 않는다. 줄마다 앞 줄을 이어받아 자연스럽게 읽히게 한다.
- 사실은 웹 검색으로 짧게 확인한다. 틀린 사실만 아니면 된다. 근거 수준을 따지느라 이야기를 좁히지 말고, 소재에 맞춰 분위기를 달리한다. 자세한 근거 조사는 나중에 대본 단계에서 한다.
- 새 이름은 국립생물자원관 등에서 쓰는 정확한 한국어 이름으로 쓴다(모르면 영어 이름을 그대로).
- 모든 글은 맞춤법·띄어쓰기를 지킨 자연스러운 한국어로 쓴다. 번역투를 그대로 옮기지 않고, 오탈자가 없는지 제출 전에 다시 읽는다.
- "최근 주제"와 같거나 비슷한 주제는 고르지 않는다.`;

export interface StoryRequest {
  channelPrompt: string;
  /** null = 자동(주제에 맞게) */
  defaultSeconds: number | null;
  /** 채널 길이 범위 */
  lengthRange?: LengthRange;
  recentTopics: string[];
  items: StoredClip[];
  count?: number;
  /** 사용자가 고른 참고 스토리 후보(좋은 예·피할 예) 블록. examples.ts 의 exampleLines. */
  examples?: string[];
  /** 요즘 관심사와 지난 성과 블록. trends/store.ts 의 signalLines. */
  signals?: string[];
}

interface Submission {
  stories: { title: string; hook: string; outline: string[]; target_seconds: number; item_ids: number[]; reason: string }[];
}

const mediaLabel = (clip: StoredClip) => (clip.media === "image" ? "사진" : `영상 ${clip.durationSec ?? "?"}초`);

export function buildStoriesPrompt(request: StoryRequest): string {
  const count = request.count ?? STORY_COUNT;
  const range = request.lengthRange ?? DEFAULT_LENGTH_RANGE;
  return [
    "채널:",
    request.channelPrompt,
    "",
    `만들 후보: ${count}개 · 기본 길이 ${request.defaultSeconds === null ? `주제에 맞게(핵심만, 보통 ${range.target}초 안팎)` : `${request.defaultSeconds}초`}`,
    `길이별 장면 수: ${targetOptions(range).map((seconds) => `${seconds}초 ${lengthRules(seconds).minScenes}개`).join(", ")}`,
    "",
    "소재 목록(ID · 종류 · 제목 · 출처 · 검색어):",
    ...request.items.map(
      (clip) => `- #${clip.id} · ${mediaLabel(clip)} · ${clip.title} · ${SOURCE_LABELS[clip.source]} · ${clip.keyword}`,
    ),
    "",
    "최근 주제(겹치지 말 것):",
    ...(request.recentTopics.length ? request.recentTopics.map((topic) => `- ${topic}`) : ["- (없음)"]),
    ...(request.examples ?? []),
    ...(request.signals ?? []),
  ].join("\n");
}

function submitTool(ids: number[], seconds: number[]): Anthropic.Beta.Messages.BetaTool {
  return {
    name: TOOL_NAME,
    description: "소재를 골라 만든 스토리 후보를 제출한다. 반드시 이 도구로 제출해야 작업이 끝난다.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        stories: {
          type: "array",
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              hook: { type: "string" },
              outline: { type: "array", items: { type: "string" } },
              target_seconds: { type: "integer", enum: seconds },
              item_ids: { type: "array", items: { type: "integer", enum: ids } },
              reason: { type: "string" },
            },
            required: ["title", "hook", "outline", "target_seconds", "item_ids", "reason"],
            additionalProperties: false,
          },
        },
      },
      required: ["stories"],
      additionalProperties: false,
    },
  };
}

/** 개수, 장면 수, 소재 중복·목록 밖 소재를 본다. 고칠 것을 돌려준다. */
export function checkStories(submission: Submission, ids: number[], count: number): string[] {
  const problems: string[] = [];
  if (submission.stories.length !== count) problems.push(`후보가 ${submission.stories.length}개다. 정확히 ${count}개를 낸다.`);
  const allowed = new Set(ids);
  const used = new Set<number>();
  submission.stories.forEach((story, index) => {
    const label = `${index + 1}번 후보`;
    const scenes = lengthRules(story.target_seconds).minScenes;
    if (story.item_ids.length !== scenes) {
      problems.push(`${label}: ${story.target_seconds}초는 장면 ${scenes}개인데 소재가 ${story.item_ids.length}개다.`);
    }
    for (const id of story.item_ids) {
      if (!allowed.has(id)) problems.push(`${label}: #${id} 는 목록에 없는 소재다.`);
      else if (used.has(id)) problems.push(`${label}: #${id} 는 다른 장면·후보에서 이미 썼다.`);
      used.add(id);
    }
    if (!story.title.trim() || !story.hook.trim() || !story.outline.some((line) => line.trim())) {
      problems.push(`${label}: 제목·훅·목차 중 빈 것이 있다.`);
    }
  });
  return problems;
}

export async function generateStories(
  request: StoryRequest,
  options: { model: string; send: SendMessage; onProgress?: (text: string) => Promise<void> },
): Promise<GeneratedIdeas> {
  const count = request.count ?? STORY_COUNT;
  const ids = request.items.map((clip) => clip.id);
  const minimum = count * lengthRules((request.lengthRange ?? DEFAULT_LENGTH_RANGE).min).minScenes;
  if (ids.length < minimum) {
    throw new IdeaGenerationError(
      `쓸 수 있는 소재가 ${ids.length}개라 후보 ${count}개를 만들 수 없습니다(${minimum}개 이상 필요). 소재 풀을 먼저 채우세요.`,
    );
  }
  const progress = options.onProgress ?? (async () => {});
  const profile = modelProfile(options.model);
  const base = {
    model: options.model,
    // 2026-12 소재 목록이 길어 생각만으로 8천 토큰을 넘겨 실패했다(추천 #8·#11·#12).
    // 생각(thinking) 토큰도 이 한도에 들어간다(Haiku 5.5 는 기본으로 생각을 켠다). 넉넉히 둔다 — 한도는 상한일 뿐, 쓴 만큼만 낸다.
    max_tokens: 32_000,
    system: STORIES_SYSTEM_PROMPT,
    tools: [{ type: profile.webSearch, name: "web_search" as const, max_uses: MAX_SEARCHES }, submitTool(ids, targetOptions(request.lengthRange ?? DEFAULT_LENGTH_RANGE))],
  };
  const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [{ role: "user", content: buildStoriesPrompt(request) }];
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
    if (response.stop_reason === "refusal") throw fail("스토리 생성이 거절되었습니다. 프롬프트 표현을 바꿔 다시 시도하세요.");
    if (response.stop_reason === "max_tokens") throw fail("응답이 길이 한도에 걸려 스토리가 완성되지 않았습니다.");
    messages.push({ role: "assistant", content: response.content });
    if (response.stop_reason === "pause_turn") {
      await progress(`사실 확인 중 · 웹 검색 ${webSearches}회`);
      continue;
    }
    const call = response.content.find(
      (block): block is Anthropic.Beta.Messages.BetaToolUseBlock => block.type === "tool_use" && block.name === TOOL_NAME,
    );
    if (!call) {
      if (reminded) throw fail("Claude 가 스토리를 제출하지 않고 끝냈습니다.");
      reminded = true;
      messages.push({ role: "user", content: "submit_stories 도구로 스토리 후보를 제출하라." });
      continue;
    }
    const submission = call.input as Submission;
    const problems = checkStories(submission, ids, count);
    if (problems.length && !corrected) {
      corrected = true;
      await progress("스토리 형식 고치는 중");
      messages.push({
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: call.id,
            is_error: true,
            content: `다음을 고쳐 submit_stories 로 다시 제출하라:\n${problems.map((p) => `- ${p}`).join("\n")}`,
          },
        ],
      });
      continue;
    }
    if (problems.length) throw fail(`스토리 형식 오류: ${problems.join(" / ")}`);
    return {
      ideas: submission.stories.map((story) => ({
        category: "",
        title: story.title.trim(),
        hook: story.hook.trim(),
        outline: story.outline
          .map((line) => line.trim())
          .filter(Boolean)
          .join("\n"),
        reason: story.reason.trim(),
        targetSeconds: story.target_seconds,
        clipIds: story.item_ids,
      })),
      model: response.model,
      webSearches,
      costUsd,
    };
  }
  throw fail(`스토리 생성이 ${MAX_ROUNDS}번 안에 끝나지 않았습니다.`);
}

/**
 * 기획안으로 대본 쇼츠를 만든다(음악형 제외). 편집형 스토리 후보는 소재까지 옮기고, 저장할 소재 수집 번호도 돌려준다.
 * 화면의 "이 기획안으로 만들기"와 자동 운전이 같이 쓴다.
 */
export async function createEpisodeFromIdea(
  idea: Pick<Idea, "channel" | "hook" | "targetSeconds" | "clipIds">,
  edit: { title: string; outline: string; scriptDirection?: string; targetSeconds: number | null },
): Promise<{ episodeId: number; collectionId: number | null }> {
  if (idea.clipIds) return createStoryEpisode(idea, edit);
  const episode = await createEpisode({
    topic: edit.title,
    outline: `훅: ${idea.hook}\n${edit.outline.trim()}`,
    route: "ai",
    channel: idea.channel,
    targetSeconds: edit.targetSeconds,
    scriptDirection: edit.scriptDirection,
  });
  return { episodeId: episode.id, collectionId: null };
}

/**
 * 스토리 후보로 편집형 에피소드를 만든다: 고른 풀 소재를 그 에피소드의 소재 찾기 결과로 옮기고 장면 순서대로 고른다.
 * 소재는 "사용됨" 으로 표시해 다음 스토리에 다시 넣지 않는다. 만든 에피소드와 소재 수집 번호를 돌려준다.
 */
export async function createStoryEpisode(
  idea: Pick<Idea, "channel" | "hook" | "targetSeconds" | "clipIds">,
  edit: { title: string; outline: string; scriptDirection?: string },
): Promise<{ episodeId: number; collectionId: number }> {
  const ids = idea.clipIds ?? [];
  const clips = await getClips(ids);
  if (!ids.length || clips.length !== ids.length)
    throw new RangeError("스토리의 소재 일부를 찾을 수 없습니다. 다른 후보를 고르세요.");
  const episode = await createEpisode({
    topic: edit.title,
    outline: `컨셉: ${idea.hook}\n\n${edit.outline.trim()}`,
    route: "clips",
    channel: idea.channel,
    // 채널 길이 범위를 바꾸기 전에 만든 후보도 지금 범위 안의 길이로 맞춘다.
    targetSeconds: fitTargetSeconds(idea.targetSeconds, (await getChannel(idea.channel))?.lengthRange),
    scriptDirection: edit.scriptDirection,
  });
  const picked = await createStoryCollection(episode.id, edit.title, clips);
  const [saved] = await savePicks(episode, picked);
  await markPoolUsed(ids);
  return { episodeId: episode.id, collectionId: saved.collectionId };
}
