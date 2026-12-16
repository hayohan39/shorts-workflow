import type { ModelOption } from "@/pipeline/model-option";

// Google Gemini API(AI Studio 키, 선불 충전)로 장면 이미지·영상을 만든다.
//   - 이미지: Nano Banana 3(gemini-nano-banana-3, generateContent). 같은 모델이 캐릭터 참고 이미지(최대 3장)를 받는다.
//   - 영상: Gemini Omni 1.2 Flash(Interactions API). 2026-12-11 시험(3초 360p): 약 20초 만에 바로 완료로 응답하고,
//     영상은 steps[].content[] 의 uri(같은 키로 내려받음)에 있다. 길이 3~15초, 해상도 360p·720p·1080p·4k, 소리 포함(합성 때 안 씀).
// 설정의 모델 ID 는 "gemini:<모델>" 로 저장한다(예전 ManyMotions 모델 ID 와 구분).
// 2026-12-11 확인: 이 키로 Veo 는 목록에 없고(10/22 종료), 이미지 시험 1장(9:16, 1K)이 참고 이미지 3장과 함께 정상 생성됐다.

export const GEMINI_PREFIX = "gemini:";
export const GEMINI_IMAGE_MODEL = `${GEMINI_PREFIX}gemini-nano-banana-3`;
/** 9:16 2K ≈ 1530×2720. 1080×1920 영상에서 천천히 확대해도 선명하다(1K 는 756×1344 이라 흐릿해진다). */
export const GEMINI_IMAGE_SIZE = "2K";
/** 이미지 1장 표준 출력 비용(USD, 2K). 입력·생각 토큰 제외. 실제 청구액은 AI Studio 결제 화면에서 본다. */
export const GEMINI_IMAGE_USD = 0.0504;
/** 한 번에 보내는 캐릭터 참고 이미지 수. */
export const GEMINI_REFERENCE_MAX = 3;

const API = "https://generativelanguage.googleapis.com/v1beta";
const ENDPOINT = `${API}/models`;

export const GEMINI_VIDEO_MODEL = `${GEMINI_PREFIX}gemini-omni-1.2-flash`;
/** 720p(720×1280) — 1080×1920 영상으로 키워도 예전 ManyMotions Kling Standard 와 비슷한 화질. */
export const GEMINI_VIDEO_RESOLUTION = "720p";
/** 영상 초당 예상 비용(USD, 720p). 360p 시험 3초가 출력 5,793토큰 — 공개 단가($0.023/초)와 맞았다. */
export const GEMINI_VIDEO_USD_PER_SECOND = 0.07;
export const GEMINI_VIDEO_SECONDS = { min: 3, max: 15 };

/** 설정 화면의 이미지 모델 선택지. */
export const GEMINI_IMAGE_OPTIONS: ModelOption[] = [
  {
    id: GEMINI_IMAGE_MODEL,
    label: `Gemini Nano Banana 3 (Google 직접, 2K, 장당 약 $${GEMINI_IMAGE_USD.toFixed(4)})`,
    detail: `캐릭터 참고 이미지 최대 ${GEMINI_REFERENCE_MAX}장`,
  },
];

/** 설정 화면의 영상 모델 선택지. */
export const GEMINI_VIDEO_OPTIONS: ModelOption[] = [
  {
    id: GEMINI_VIDEO_MODEL,
    label: `Gemini Omni 1.2 Flash (Google 직접, ${GEMINI_VIDEO_RESOLUTION}, 초당 약 $${GEMINI_VIDEO_USD_PER_SECOND.toFixed(2)})`,
    detail: `${GEMINI_VIDEO_SECONDS.min}~${GEMINI_VIDEO_SECONDS.max}초`,
  },
];

/** 영상 한 장면의 예상 비용(USD). */
export function geminiVideoUsd(seconds: number): number {
  return clampSeconds(seconds) * GEMINI_VIDEO_USD_PER_SECOND;
}

function clampSeconds(seconds: number): number {
  return Math.min(GEMINI_VIDEO_SECONDS.max, Math.max(GEMINI_VIDEO_SECONDS.min, Math.round(seconds)));
}

export function isGeminiModel(id: string | null | undefined): boolean {
  return Boolean(id?.startsWith(GEMINI_PREFIX));
}

export function readGeminiKey(env: Record<string, string | undefined> = process.env): string {
  const key = env.GEMINI_API_KEY?.trim();
  if (!key) throw new Error("GEMINI_API_KEY 가 없습니다. Google AI Studio 에서 발급한 키를 GitHub Secrets 에 넣으세요.");
  return key;
}

export interface GeminiImageRequest {
  modelId: string;
  prompt: string;
  references: { data: Buffer; mimeType: string }[];
  aspectRatio: string;
}

export interface GeminiImage {
  bytes: Buffer;
  mimeType: string;
  /** 응답의 토큰 사용량(비용 확인용). */
  outputTokens: number | null;
}

interface GenerateResponse {
  error?: { status?: string; message?: string };
  candidates?: {
    finishReason?: string;
    content?: { parts?: { text?: string; inlineData?: { mimeType?: string; data?: string } }[] };
  }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { candidatesTokenCount?: number };
}

/** 이미지 한 장. 거절·빈 응답은 이유와 함께 오류로 던진다. */
export async function generateGeminiImage(
  input: GeminiImageRequest,
  deps: { key: string; fetchImpl?: typeof fetch },
): Promise<GeminiImage> {
  const model = input.modelId.slice(GEMINI_PREFIX.length);
  const parts: unknown[] = [{ text: input.prompt }];
  for (const reference of input.references.slice(0, GEMINI_REFERENCE_MAX)) {
    parts.push({ inline_data: { mime_type: reference.mimeType, data: reference.data.toString("base64") } });
  }
  const response = await (deps.fetchImpl ?? fetch)(`${ENDPOINT}/${model}:generateContent`, {
    method: "POST",
    redirect: "error",
    headers: { "Content-Type": "application/json", "x-goog-api-key": deps.key },
    body: JSON.stringify({
      contents: [{ role: "user", parts }],
      generationConfig: {
        responseModalities: ["IMAGE"],
        imageConfig: { aspectRatio: input.aspectRatio, imageSize: GEMINI_IMAGE_SIZE },
      },
    }),
  });
  const json = (await response.json().catch(() => ({}))) as GenerateResponse;
  if (!response.ok || json.error) {
    throw new Error(`Gemini 이미지 생성 실패(HTTP ${response.status}): ${json.error?.message?.replaceAll(deps.key, "***") ?? "응답을 읽을 수 없습니다"}`);
  }
  const candidate = json.candidates?.[0];
  const image = candidate?.content?.parts?.find((part) => part.inlineData?.data)?.inlineData;
  if (!image?.data) {
    const reason = json.promptFeedback?.blockReason ?? candidate?.finishReason ?? "알 수 없음";
    throw new Error(`Gemini 가 이미지를 돌려주지 않았습니다(${reason}). 프롬프트를 바꿔 다시 시도하세요.`);
  }
  return {
    bytes: Buffer.from(image.data, "base64"),
    mimeType: image.mimeType ?? "image/jpeg",
    outputTokens: json.usageMetadata?.candidatesTokenCount ?? null,
  };
}

interface InteractionResponse {
  id?: string;
  status?: string;
  error?: { message?: string; code?: string };
  steps?: { type?: string; content?: { type?: string; uri?: string; mime_type?: string }[] }[];
  usage?: { total_output_tokens?: number };
}

export interface GeminiVideoRequest {
  modelId: string;
  prompt: string;
  seconds: number;
  aspectRatio: string;
}

/** 영상 한 편(Interactions API). 끝나면 영상 파일을 같은 키로 내려받아 돌려준다. */
export async function generateGeminiVideo(
  input: GeminiVideoRequest,
  deps: {
    key: string;
    fetchImpl?: typeof fetch;
    poll?: { intervalMs: number; timeoutMs: number; sleep?: (ms: number) => Promise<void> };
  },
): Promise<GeminiImage> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const headers = { "Content-Type": "application/json", "x-goog-api-key": deps.key };
  const read = async (response: Response) => {
    const json = (await response.json().catch(() => ({}))) as InteractionResponse;
    if (!response.ok || json.error) {
      throw new Error(`Gemini 영상 생성 실패(HTTP ${response.status}): ${json.error?.message?.replaceAll(deps.key, "***") ?? "응답을 읽을 수 없습니다"}`);
    }
    return json;
  };
  let interaction = await read(
    await fetchImpl(`${API}/interactions`, {
      method: "POST",
      redirect: "error",
      headers,
      body: JSON.stringify({
        model: input.modelId.slice(GEMINI_PREFIX.length),
        input: input.prompt,
        response_format: {
          type: "video",
          delivery: "uri",
          duration: `${clampSeconds(input.seconds)}s`,
          resolution: GEMINI_VIDEO_RESOLUTION,
          aspect_ratio: input.aspectRatio,
        },
      }),
    }),
  );
  // 시험에서는 바로 completed 로 왔다. 혹시 진행 중으로 오면 끝날 때까지 다시 묻는다.
  const poll = deps.poll ?? { intervalMs: 10_000, timeoutMs: 15 * 60_000 };
  const sleep = poll.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let waited = 0; interaction.status !== "completed"; waited += poll.intervalMs) {
    if (interaction.status === "failed" || interaction.status === "cancelled") {
      throw new Error(`Gemini 영상 생성이 ${interaction.status} 로 끝났습니다.`);
    }
    if (!interaction.id || waited >= poll.timeoutMs) throw new Error("Gemini 영상 생성이 제한 시간 안에 끝나지 않았습니다.");
    await sleep(poll.intervalMs);
    interaction = await read(await fetchImpl(`${API}/interactions/${encodeURIComponent(interaction.id)}`, { headers, redirect: "error" }));
  }
  const video = interaction.steps
    ?.flatMap((step) => step.content ?? [])
    .find((content) => content.type === "video" && content.uri);
  if (!video?.uri) throw new Error("Gemini 가 영상을 돌려주지 않았습니다. 프롬프트를 바꿔 다시 시도하세요.");
  // 응답에 담긴 주소나 리디렉션으로 키가 다른 서버에 넘어가지 않게 한다.
  const download = new URL(video.uri);
  if (download.origin !== new URL(API).origin || download.username || download.password) {
    throw new Error("Gemini 영상 다운로드 주소를 확인할 수 없습니다.");
  }
  const file = await fetchImpl(download.href, { redirect: "error", headers: { "x-goog-api-key": deps.key } });
  if (!file.ok) throw new Error(`Gemini 영상을 내려받지 못했습니다(HTTP ${file.status}).`);
  return {
    bytes: Buffer.from(await file.arrayBuffer()),
    mimeType: video.mime_type ?? "video/mp4",
    outputTokens: interaction.usage?.total_output_tokens ?? null,
  };
}
