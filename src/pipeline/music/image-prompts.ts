import type Anthropic from "@anthropic-ai/sdk";
import { guidanceLines } from "@/pipeline/music/guidance";
import type { SendMessage } from "@/pipeline/script/generate";
import { roundCost } from "@/pipeline/script/pricing";

// 하박 이미지 프롬프트: 곡 제목·컨셉과 장면마다 부르는 가사를 보고, 장면별 이미지 프롬프트를 쓴다.
// 장면을 잇는 것은 캐릭터와 색감이고, 장소·행동·표정·구도는 가사를 따라 자유롭게 달라진다(2026-12-22 #39 세 장면이 거의 같았던 문제).
// 생성은 Gemini(장마다 약 $0.05), 여기서는 프롬프트만(Claude, 1회 $0.01 미만). submit_images(strict)로 받는다.

const TOOL_NAME = "submit_images";
const MAX_ROUNDS = 3;
/** 모든 프롬프트 끝에 붙인다: 세로 화면, 화면 안에 글자가 없게(가사 자막과 겹치지 않게). */
export const PROMPT_SUFFIX = "vertical 9:16 composition, no text, no letters, no captions, no logos, no watermark";

export const IMAGE_PROMPTS_SYSTEM = `You write image-generation prompts for a vertical (9:16) music short. The song is in Korean; prompts are in English.
Submit them with the submit_images tool; that submission is the result of this task.

Each scene is one still image that fills the screen while its lyrics are sung, then cuts to the next. The images are all the viewer has to look at, so when two of them look alike at a glance the short feels frozen and gets thrown away.

- One prompt per scene, in order. Start from that scene's own lyrics and picture a moment that only those lines could produce: something they mention, remember, wish for or exaggerate. Place, action, emotion and framing are yours to choose and can change freely from scene to scene, including remembered or imagined places.
- The concept gives the song's mood and story. If it describes a setting, pose or props, that is one moment of the song, not the backdrop of every scene.
- style: one short phrase added to every prompt, so it holds only what all the images share: palette and overall mood. Location, lighting and time of day belong in the scene prompts. If there is no channel character, also name the art technique here, and describe any recurring lead the same way in each prompt.
- Never ask for text, letters, signs, captions or logos in the image; lyrics are shown as subtitles on top.
- Never depict a real person, a real singer, a celebrity look-alike, or a real brand or trademark. If the concept names one, describe a generic equivalent instead.
- Each prompt: 1-3 sentences, concrete subjects and composition, no camera jargon lists.
- If a channel guide or a direction for this song is given (written in Korean), follow it for style, mood and subjects, while still obeying the rules above.
- characters: one boolean per scene, in order. If a channel character is given, set true for scenes where the character should appear (usually most scenes, but only where it fits). Those images are made from the character's reference image, which supplies its face, body and the art technique. You cannot see that image, so refer to it as "the character from the reference image" and leave those out of the prompt and the style. What it does, feels and wears is yours to write; dressing it for the situation is part of the fun. A scene set to false has no reference, so name an art technique in that prompt. If no channel character is given, set all to false.
- If character drawing rules are given (in Korean), they describe how the channel wants its images to look. Choose the palette and mood so they do not contradict them (for example bright and cute if they ask for that, not gritty or dark).
- If prompts from an earlier version are given, that version is being replaced. Find different moments and places for this one.`;

export interface ImagePromptRequest {
  title: string;
  concept: string;
  scenes: { no: number; start: number; end: number; lyrics: string[] }[];
  /** 채널 지침(채널 설정, 모든 곡 공통) */
  guide?: string;
  /** 이번 곡 제작 방향(가사 탭) */
  direction?: string;
  /** 채널 대표 캐릭터(참고 이미지가 있고 사용으로 켠 채널만) */
  character?: { name: string; description: string; imageNotes?: string } | null;
  /** 구성을 다시 짤 때: 바로 앞 구성에서 쓴 프롬프트(비슷한 그림이 다시 나오지 않게) */
  previousPrompts?: string[];
}

export interface ImagePrompts {
  style: string;
  prompts: string[];
  /** 장면마다 캐릭터 참고 이미지를 쓸지(캐릭터가 없으면 모두 false) */
  characters: boolean[];
  model: string;
  costUsd: number | null;
}

export class ImagePromptError extends Error {
  costUsd: number | null = null;
  constructor(message: string) {
    super(message);
    this.name = "ImagePromptError";
  }
}

export function buildImagePromptsMessage(request: ImagePromptRequest): string {
  return [
    `Song title: ${request.title}`,
    `Concept: ${request.concept.trim() || "(none, infer from the title and lyrics)"}`,
    ...guidanceLines(request, { guide: "Channel guide", direction: "Direction for this song" }),
    ...(request.character
      ? [
          "",
          `Channel character: ${request.character.name.trim() || "the channel mascot"}${request.character.description.trim() ? ` (described in Korean: ${request.character.description.trim()})` : ""}`,
          ...(request.character.imageNotes?.trim() ? ["Character drawing rules (in Korean, must follow):", request.character.imageNotes.trim()] : []),
        ]
      : ["", "Channel character: none (set all characters to false)"]),
    "",
    `Scenes (${request.scenes.length}):`,
    ...request.scenes.map(
      (scene) =>
        `${scene.no}. ${scene.start.toFixed(1)}s-${scene.end.toFixed(1)}s lyrics: ${scene.lyrics.length ? scene.lyrics.join(" / ") : "(instrumental)"}`,
    ),
    ...(request.previousPrompts?.length
      ? ["", "Prompts from the earlier version being replaced:", ...request.previousPrompts.map((prompt) => `- ${prompt}`)]
      : []),
  ].join("\n");
}

const submitTool: Anthropic.Beta.Messages.BetaTool = {
  name: TOOL_NAME,
  description: "Submit the shared style and one image prompt per scene, in scene order. You must submit with this tool.",
  strict: true,
  input_schema: {
    type: "object",
    properties: {
      style: { type: "string" },
      prompts: { type: "array", items: { type: "string" } },
      characters: { type: "array", items: { type: "boolean" } },
    },
    required: ["style", "prompts", "characters"],
    additionalProperties: false,
  },
};

/** 장면 수만큼, 빈 것 없이 받았는가. 고칠 것을 돌려준다. */
export function checkImagePrompts(input: { style: string; prompts: string[] }, count: number): string[] {
  const problems: string[] = [];
  if (input.prompts.length !== count) problems.push(`Submit exactly ${count} prompts (got ${input.prompts.length}).`);
  if (!input.style.trim()) problems.push("style is empty.");
  if (input.prompts.some((prompt) => !prompt.trim())) problems.push("A prompt is empty.");
  return problems;
}

/** 장면 프롬프트 + 공통 스타일 + 고정 꼬리(세로·글자 없음). */
export function fullPrompt(prompt: string, style: string): string {
  return [prompt.trim().replace(/[.\s]+$/, ""), style.trim().replace(/[.\s]+$/, ""), PROMPT_SUFFIX].filter(Boolean).join(". ");
}

export async function writeImagePrompts(
  request: ImagePromptRequest,
  options: { model: string; send: SendMessage },
): Promise<ImagePrompts> {
  const count = request.scenes.length;
  const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [{ role: "user", content: buildImagePromptsMessage(request) }];
  let costUsd: number | null = 0;
  let corrected = false;
  const fail = (message: string) => {
    const error = new ImagePromptError(message);
    error.costUsd = costUsd;
    return error;
  };
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const response = await options.send({
      model: options.model,
      // 생각(thinking) 토큰도 이 한도에 들어간다(Haiku 5.5 는 기본으로 생각을 켠다). 넉넉히 둔다 — 한도는 상한일 뿐, 쓴 만큼만 낸다.
      max_tokens: 16_000,
      system: IMAGE_PROMPTS_SYSTEM,
      tools: [submitTool],
      messages,
    } as Parameters<SendMessage>[0]);
    const cost = roundCost(response.model, response.usage);
    costUsd = costUsd === null || cost === null ? null : costUsd + cost;
    if (response.stop_reason === "refusal")
      throw fail("이미지 프롬프트 작성이 거절되었습니다. 컨셉 표현을 바꿔 다시 시도하세요.");
    if (response.stop_reason === "max_tokens") throw fail("응답이 길이 한도에 걸려 프롬프트가 완성되지 않았습니다.");
    messages.push({ role: "assistant", content: response.content });
    const call = response.content.find(
      (block): block is Anthropic.Beta.Messages.BetaToolUseBlock => block.type === "tool_use" && block.name === TOOL_NAME,
    );
    if (!call) {
      messages.push({ role: "user", content: "Submit with the submit_images tool now." });
      continue;
    }
    const input = call.input as { style: string; prompts: string[]; characters?: boolean[] };
    const problems = checkImagePrompts(input, count);
    if (problems.length && !corrected) {
      corrected = true;
      messages.push({
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: call.id, is_error: true, content: `Fix and resubmit:\n- ${problems.join("\n- ")}` },
        ],
      });
      continue;
    }
    if (problems.length) throw fail(`이미지 프롬프트 형식 오류: ${problems.join(" / ")}`);
    // 캐릭터가 없으면 표시를 무시하고, 있으면 장면 수에 맞춘다(모자라면 false).
    const characters = input.prompts.map((_, i) => Boolean(request.character) && input.characters?.[i] === true);
    return {
      style: input.style.trim(),
      prompts: input.prompts.map((prompt) => prompt.trim()),
      characters,
      model: response.model,
      costUsd,
    };
  }
  throw fail(`이미지 프롬프트를 ${MAX_ROUNDS}번 안에 받지 못했습니다.`);
}
