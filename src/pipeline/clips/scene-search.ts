import type Anthropic from "@anthropic-ai/sdk";
import { USER_AGENT } from "@/pipeline/clips/http";
import { KEYWORD_MODEL, normalizeKeywords, type CreateMessage } from "@/pipeline/clips/keywords";
import { SOURCE_LABELS, type ClipCandidate } from "@/pipeline/clips/types";
import type { ResearchItem, Scene } from "@/pipeline/script/schema";

// 장면 모두 새로 찾기(scene-reset.ts)에서 Claude 가 하는 두 가지. 대본 기본 모델(Haiku 5.5)로 부른다.
//   1) 장면마다 내레이션에 나오는 새로 영어 검색어를 만든다(쇼츠 한 편에 한 번).
//   2) 찾은 소재의 미리보기를 보고 내레이션에 맞는 것을 고른다(장면마다 한 번). 제목이 틀린 사진이 있어 제목만으로는 고를 수 없다.
// 4장면 기준 모두 합쳐 입력 수만 토큰이라 $0.01 안쪽이다.

/** 사진을 보고 고를 때 보여 주는 후보 수 */
export const LOOK_LIMIT = 10;
/** 고르는 수(앞의 것이 저장되지 않으면 다음 것을 쓴다) */
const PICK_LIMIT = 4;
const PREVIEW_MAX_BYTES = 4 * 1024 * 1024;

const PLAN_SYSTEM = `You find stock photos and clips for a Korean YouTube Shorts script about birds.
For each scene, write 1-3 English search queries for free photo and video libraries.
- The narration decides what must be on screen. The visual note is only a hint; ignore species it names that the narration does not.
- If the narration names a species, the first query is its common English name and the second its scientific name. Do not add broader queries.
- If it only names a group (hummingbirds, sunbirds, penguins), use the group name, and add the action when it matters: "hummingbird hovering flower".
- If it describes a species without naming it ("this hummingbird"), find the research note or visual note with the same features and use the species named there.
- Never guess a species: if neither the narration nor the notes name it, use the group name.
- If a scene compares two birds, pick the one the scene is mainly about.
- Start every query with the bird's name, 1-4 words, no style or camera words.`;

const PLAN_SCHEMA = {
  type: "object",
  properties: {
    scenes: {
      type: "array",
      items: {
        type: "object",
        properties: { no: { type: "integer" }, queries: { type: "array", items: { type: "string" } } },
        required: ["no", "queries"],
        additionalProperties: false,
      },
    },
  },
  required: ["scenes"],
  additionalProperties: false,
};

type SceneText = Pick<Scene, "no" | "narration" | "prompt">;

async function ask<T>(send: CreateMessage, system: string, schema: Record<string, unknown>, content: Anthropic.ContentBlockParam[]): Promise<T> {
  const response = await send({
    model: KEYWORD_MODEL,
    max_tokens: 4_000,
    system,
    output_config: { effort: "low", format: { type: "json_schema", schema } },
    messages: [{ role: "user", content }],
  });
  const text = response.content.find((block) => block.type === "text")?.text ?? "";
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`Claude 응답을 읽지 못했습니다(${response.stop_reason}: ${text.slice(0, 200) || "없음"}).`);
  }
}

/**
 * 장면 번호 → 영어 검색어(첫 번째가 가장 정확한 이름). 빠진 장면이 있으면 오류.
 * 내레이션이 "이 벌새" 처럼 이름을 빼고 말할 때가 있어 종 이름이 적힌 대본의 조사 기록도 넘긴다(2026-12-24 #41).
 */
export async function planSceneQueries(
  topic: string,
  scenes: SceneText[],
  research: Pick<ResearchItem, "claim" | "sources">[],
  send: CreateMessage,
): Promise<Map<number, string[]>> {
  const text = [
    `Topic: ${topic}`,
    `Research notes:\n${research.map((item) => `- ${item.claim} (${item.sources.map((source) => source.title).join("; ")})`).join("\n") || "none"}`,
    ...scenes.map((scene) => `Scene ${scene.no}\nNarration: ${scene.narration}\nVisual note: ${scene.prompt}`),
  ].join("\n\n");
  const plan = await ask<{ scenes?: { no?: unknown; queries?: unknown }[] }>(send, PLAN_SYSTEM, PLAN_SCHEMA, [{ type: "text", text }]);
  const queries = new Map((plan.scenes ?? []).map((scene) => [Number(scene.no), normalizeKeywords(scene.queries).slice(0, 3)]));
  const missing = scenes.filter((scene) => !queries.get(scene.no)?.length);
  if (missing.length) throw new Error(`장면 ${missing.map((scene) => scene.no).join("·")}의 검색어를 받지 못했습니다. 다시 시도하세요.`);
  return queries;
}

const LOOK_SYSTEM = `You choose footage for one scene of a Korean YouTube Short about birds. Look at each numbered candidate; titles can be wrong, so trust the picture.
Return the numbers of the candidates that fit, best first, at most ${PICK_LIMIT}.
Reject a candidate if:
- the bird in the narration is not in the picture, or the picture shows a different species than the one the narration names
- the bird clearly contradicts the colors or features the narration describes
- the bird is tiny, mostly hidden, badly blurred, or facing fully away
- it is a drawing, toy, statue, dead or captive-in-hand bird, or has large text or a watermark
Prefer a large clear bird doing what the narration describes. If the narration points at a feature (eyes, chin strap, crest), prefer pictures where that feature is easy to see. Return an empty list if none fit.`;

const LOOK_SCHEMA = {
  type: "object",
  properties: { best: { type: "array", items: { type: "integer" } } },
  required: ["best"],
  additionalProperties: false,
};

type ImageType = "image/jpeg" | "image/png" | "image/webp" | "image/gif";

function imageType(bytes: Buffer): ImageType | null {
  if (bytes.subarray(0, 3).toString("hex") === "ffd8ff") return "image/jpeg";
  if (bytes.toString("latin1", 1, 4) === "PNG") return "image/png";
  if (bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  return bytes.toString("latin1", 0, 3) === "GIF" ? "image/gif" : null;
}

/** 후보의 미리보기 그림. 받지 못하면 null(그 후보만 뺀다). */
async function preview(clip: ClipCandidate, fetchImpl: typeof fetch): Promise<Anthropic.ImageBlockParam | null> {
  const urls = clip.media === "image" ? [clip.previewUrl, clip.thumbnailUrl, clip.downloadUrl] : [clip.thumbnailUrl];
  for (const url of new Set(urls)) {
    if (!url) continue;
    try {
      const response = await fetchImpl(url, { headers: { "user-agent": USER_AGENT, accept: "*/*" }, signal: AbortSignal.timeout(20_000) });
      const bytes = Buffer.from(await response.arrayBuffer());
      const type = imageType(bytes);
      if (response.ok && type && bytes.length <= PREVIEW_MAX_BYTES)
        return { type: "image", source: { type: "base64", media_type: type, data: bytes.toString("base64") } };
    } catch {
      // 다음 주소로
    }
  }
  return null;
}

/** 미리보기를 보고 장면에 맞는 소재를 좋은 순서로 고른다. 맞는 것이 없으면 빈 배열. */
export async function pickByLooking<T extends ClipCandidate>(
  scene: SceneText,
  queries: string[],
  clips: T[],
  deps: { send: CreateMessage; fetchImpl?: typeof fetch },
): Promise<T[]> {
  const shown = (await Promise.all(clips.map(async (clip) => ({ clip, image: await preview(clip, deps.fetchImpl ?? fetch) })))).flatMap(
    ({ clip, image }) => (image ? [{ clip, image }] : []),
  );
  if (!shown.length) throw new Error("찾은 소재의 미리보기를 받지 못했습니다. 잠시 뒤에 다시 시도하세요.");
  const { best } = await ask<{ best?: unknown }>(deps.send, LOOK_SYSTEM, LOOK_SCHEMA, [
    { type: "text", text: `Narration: ${scene.narration}\nBird: ${queries.join(" / ")}\nVisual note: ${scene.prompt}` },
    ...shown.flatMap(({ clip, image }, index) => [
      { type: "text" as const, text: `${index + 1}. ${clip.media === "video" ? "video (one frame)" : "photo"} · ${clip.title} · ${SOURCE_LABELS[clip.source]}` },
      image,
    ]),
  ]);
  const order = Array.isArray(best) ? [...new Set(best.map(Number))] : [];
  return order.flatMap((no) => shown[no - 1]?.clip ?? []).slice(0, PICK_LIMIT);
}
