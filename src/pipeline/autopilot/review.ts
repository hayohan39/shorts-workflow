import type Anthropic from "@anthropic-ai/sdk";
import type { ReviewIssue } from "@/pipeline/autopilot/store";
import type { SceneFrame } from "@/pipeline/autopilot/media-check";
import type { CreateMessage } from "@/pipeline/clips/keywords";
import type { Script } from "@/pipeline/scripts";

// 사람 대신 하는 두 번의 검토. 대본은 쓴 모델(기본 Haiku)보다 위의 모델이 본다 — 같은 모델은 자기 실수를 잘 놓친다.
//   1) 대본: 사실 근거·건강 표현·말의 흐름
//   2) 완성 영상: 장면마다 뽑은 화면이 내레이션과 맞는지, 잘리거나 이상한 곳이 없는지
// 통과 여부는 모델의 총평이 아니라 막는 문제(blocker)가 있는지로 정한다.

export const REVIEW_MODEL = "claude-sonnet-5-6";

const ISSUE_PROPERTIES = {
  severity: { type: "string", enum: ["blocker", "minor"] },
  problem: { type: "string" },
  fix: { type: "string" },
};

const SCRIPT_SYSTEM = `당신은 한국어 유튜브 쇼츠 채널의 편집장이다. 올리기 전 대본을 검토한다. 이 검토가 마지막이고, 뒤에 사람이 보지 않는다.

막아야 하는 문제(blocker)만 blocker 로 표시한다:
- 사실이 틀렸거나, 조사 근거에 없는 수치·효과를 단정한다
- 건강·피부·임신: 치료·완치·예방을 약속하거나, 의사·전문가인 것처럼 진단·처방하거나, 진료를 미루게 한다. 특정 제품을 권한다
- 1번 장면이 던진 질문에 끝까지 답하지 않거나, 장면끼리 이야기가 이어지지 않는다
- 내레이션이 한국어로 어색해 뜻이 통하지 않거나, 오탈자가 있다
- 편집형(소재 목록이 있을 때): 내레이션이 그 장면의 소재와 다른 새·행동을 말한다
- 최근 쇼츠와 사실상 같은 내용이다
- 특정인·업체 비방, 혐오, 아이에게 위험한 행동

취향, 더 재미있을 수 있는 표현, 작은 다듬기는 minor 다. 문제가 없으면 빈 목록을 낸다. 문제를 억지로 찾지 않는다.
problem 은 무엇이 왜 문제인지, fix 는 다음 대본을 쓸 사람이 그대로 따를 수 있는 지시로 쓴다. scene 은 장면 번호, 전체에 관한 것이면 0.`;

const SCRIPT_SCHEMA = {
  type: "object",
  properties: {
    issues: {
      type: "array",
      items: {
        type: "object",
        properties: { scene: { type: "integer" }, ...ISSUE_PROPERTIES },
        required: ["scene", "severity", "problem", "fix"],
        additionalProperties: false,
      },
    },
  },
  required: ["issues"],
  additionalProperties: false,
};

const FINAL_SYSTEM = `당신은 한국어 유튜브 쇼츠 채널의 최종 검수자다. 완성 영상에서 장면마다 앞쪽·뒤쪽 화면을 한 장씩 보여 준다. 이 검수가 마지막이고, 뒤에 사람이 보지 않는다. 글이 아니라 화면을 보고 판단한다.

막아야 하는 문제(blocker):
- mismatch: 내레이션이 말하는 대상이 화면에 없거나 다른 종·다른 물건이다
- cropped: 주인공의 얼굴·머리가 화면 밖으로 잘렸거나 너무 작아 알아볼 수 없다
- distorted: 손발·얼굴·몸이 눈에 띄게 뭉개졌거나 겹쳤다, 사진이 심하게 흐리다
- character: 캐릭터 참고 이미지와 다른 캐릭터로 보인다(옷·자세·표정·배경은 달라도 된다)
- text: 이미지 안에 깨진 글자나 워터마크가 크게 보인다
- caption: 자막이 화면 밖으로 나가거나 읽을 수 없다
- other: 그 밖에 이대로 올리면 안 되는 것

자막은 화면 아래쪽에 합성한 것이라 정상이다. 위아래가 흐린 배경인 것도 정상이다. 분위기나 취향은 minor 다. 문제가 없으면 빈 목록을 낸다.
fix 는 새로 만들 이미지의 영어 프롬프트다: 장면 전체를 처음부터 다시 묘사하고 문제를 피하는 조건을 넣는다. 무료 소재 장면이나 자막 문제면 빈 문자열.`;

export const FINAL_KINDS = ["mismatch", "cropped", "distorted", "character", "text", "caption", "other"] as const;
export type FinalKind = (typeof FINAL_KINDS)[number];

const FINAL_SCHEMA = {
  type: "object",
  properties: {
    issues: {
      type: "array",
      items: {
        type: "object",
        properties: { scene: { type: "integer" }, kind: { type: "string", enum: FINAL_KINDS }, ...ISSUE_PROPERTIES },
        required: ["scene", "kind", "severity", "problem", "fix"],
        additionalProperties: false,
      },
    },
  },
  required: ["issues"],
  additionalProperties: false,
};

async function ask<T>(send: CreateMessage, system: string, schema: Record<string, unknown>, content: Anthropic.ContentBlockParam[]): Promise<T[]> {
  const response = await send({
    model: REVIEW_MODEL,
    max_tokens: 16_000,
    system,
    output_config: { effort: "medium", format: { type: "json_schema", schema } },
    messages: [{ role: "user", content }],
  });
  const text = response.content.find((block) => block.type === "text")?.text ?? "";
  try {
    const { issues } = JSON.parse(text) as { issues: T[] };
    if (Array.isArray(issues)) return issues;
  } catch {
    // 아래에서 알린다
  }
  // 읽지 못한 리뷰를 통과로 보지 않는다.
  throw new Error(`AI 리뷰 응답을 읽지 못했습니다(${response.stop_reason}: ${text.slice(0, 200) || "없음"}).`);
}

const sceneOf = (scene: number, scenes: { no: number }[]) => (scenes.some((item) => item.no === scene) ? scene : null);
export const isPassed = (issues: Pick<ReviewIssue, "severity">[]) => !issues.some((issue) => issue.severity === "blocker");

export interface ScriptReviewInput {
  script: Pick<Script, "title" | "description" | "scenes" | "research" | "warnings">;
  topic: string;
  /** 채널 대본 지침 */
  guide: string;
  /** 편집형: 장면 순서대로의 소재 제목 */
  clips: string[];
  recentTitles: string[];
}

export async function reviewScript(input: ScriptReviewInput, send: CreateMessage): Promise<ReviewIssue[]> {
  const { script } = input;
  const text = [
    `주제: ${input.topic}`,
    `채널 지침:\n${input.guide || "(없음)"}`,
    `제목: ${script.title}`,
    ...script.scenes.map((scene, index) =>
      [`장면 ${scene.no}`, `내레이션: ${scene.narration}`, `화면: ${input.clips[index] ? `소재 "${input.clips[index]}"` : scene.prompt}`].join("\n"),
    ),
    `설명란:\n${script.description}`,
    `조사 근거:\n${script.research.map((item) => `- [${item.evidence}] ${item.claim} (${item.sources.map((source) => source.title).join("; ") || "출처 없음"})`).join("\n") || "(없음)"}`,
    `자동 검사 경고:\n${script.warnings.map((warning) => `- ${warning.message}`).join("\n") || "(없음)"}`,
    `최근 쇼츠:\n${input.recentTitles.map((title) => `- ${title}`).join("\n") || "(없음)"}`,
  ].join("\n\n");
  const issues = await ask<ReviewIssue & { scene: number }>(send, SCRIPT_SYSTEM, SCRIPT_SCHEMA, [{ type: "text", text }]);
  return issues.map(({ scene, severity, problem, fix }) => ({ scene: sceneOf(scene, script.scenes), severity, problem, fix }));
}

export interface FinalIssue extends ReviewIssue {
  kind: FinalKind;
}

export async function reviewFinal(
  input: {
    script: Pick<Script, "title" | "scenes">;
    frames: SceneFrame[];
    /** 무료 소재로 채운 장면 번호 */
    clipScenes: number[];
    /** 캐릭터 참고 이미지(대표 한 장). 없으면 null */
    character: Anthropic.ImageBlockParam | null;
  },
  send: CreateMessage,
): Promise<FinalIssue[]> {
  const { script } = input;
  const content: Anthropic.ContentBlockParam[] = [{ type: "text", text: `제목: ${script.title}` }];
  if (input.character) content.push({ type: "text", text: "캐릭터 참고 이미지:" }, input.character);
  for (const scene of script.scenes) {
    const source = input.clipScenes.includes(scene.no) ? "무료 소재" : `AI 이미지, 요청한 화면: ${scene.prompt}${scene.character ? " (캐릭터가 나와야 함)" : ""}`;
    content.push({ type: "text", text: `장면 ${scene.no} · ${source}\n내레이션: ${scene.narration}` });
    for (const frame of input.frames.filter((item) => item.scene === scene.no))
      content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: frame.jpeg.toString("base64") } });
  }
  const issues = await ask<FinalIssue & { scene: number }>(send, FINAL_SYSTEM, FINAL_SCHEMA, content);
  return issues.map(({ scene, kind, severity, problem, fix }) => ({ scene: sceneOf(scene, script.scenes), kind, severity, problem, fix }));
}
