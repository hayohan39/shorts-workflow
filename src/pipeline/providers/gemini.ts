import type { ModelOption } from "@/pipeline/catalog";

// Google Gemini API(AI Studio 키, 선불 크레딧)로 장면 이미지를 만든다. ManyMotions 를 거치지 않는다.
//   - 이미지: Nano Banana 2(gemini-3.1-flash-image). 같은 모델이 캐릭터 참고 이미지(최대 3장)를 받는다.
//   - 영상(Gemini Omni Flash, Interactions API)은 성공 응답 형식을 시험 생성으로 확인한 뒤 붙인다.
// 설정의 모델 ID 는 "gemini:<모델>" 로 저장해 ManyMotions 모델과 구분한다.
// 2026-12-11 확인: 이 키로 Veo 는 목록에 없고(10/22 종료), 이미지 시험 1장(9:16, 1K)이 참고 이미지 3장과 함께 정상 생성됐다.

export const GEMINI_PREFIX = "gemini:";
export const GEMINI_IMAGE_MODEL = `${GEMINI_PREFIX}gemini-3.1-flash-image`;
/** 9:16 2K ≈ 1536×2752. 1080×1920 영상에서 천천히 확대해도 선명하다(1K 는 768×1376 이라 흐릿해진다). */
export const GEMINI_IMAGE_SIZE = "2K";
/** 이미지 1장 예상 비용(USD, 2K). 실제 청구액은 AI Studio 결제 화면에서 본다. */
export const GEMINI_IMAGE_USD = 0.1;
/** 한 번에 보내는 캐릭터 참고 이미지 수. */
export const GEMINI_REFERENCE_MAX = 3;

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";

/** 설정 화면의 이미지 모델 목록에 덧붙이는 선택지. */
export const GEMINI_IMAGE_OPTIONS: ModelOption[] = [
  {
    id: GEMINI_IMAGE_MODEL,
    label: `Gemini Nano Banana 2 (Google 직접, 2K, 장당 약 $${GEMINI_IMAGE_USD.toFixed(2)})`,
    vertical: true,
    fiveSeconds: null,
    detail: `캐릭터 참고 이미지 최대 ${GEMINI_REFERENCE_MAX}장`,
    multiRef: true,
  },
];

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

/** 이미지 한 장. 거절·빈 응답은 이유와 함께 오류로 던진다(크레딧이 아니라 실제 요청 단위로 청구된다). */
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
    throw new Error(`Gemini 이미지 생성 실패(HTTP ${response.status}): ${json.error?.message ?? "응답을 읽을 수 없습니다"}`);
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
