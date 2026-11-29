// Google Cloud Text-to-Speech (Chirp 3 HD 내레이션). REST v1 text:synthesize 를 API 키로 부른다.
// 키는 Text-to-Speech API 만 쓰게 제한해 GitHub Secrets 의 GOOGLE_TTS_API_KEY 로 둔다(발급: docs/apis.md).
// 키는 주소가 아니라 헤더(X-Goog-Api-Key)로 보낸다: 오류 메시지나 로그에 주소가 찍혀도 키가 남지 않게.

const ENDPOINT = "https://texttospeech.googleapis.com/v1/text:synthesize";
/** 요청 한 번에 보낼 수 있는 글(바이트). 한국어는 글자당 3바이트라 약 1,600자. */
export const GOOGLE_TTS_MAX_BYTES = 5_000;

export function readGoogleTtsKey(env: Record<string, string | undefined> = process.env): string {
  const key = env.GOOGLE_TTS_API_KEY;
  if (!key) {
    throw new Error(
      "GOOGLE_TTS_API_KEY 가 없습니다. Google Cloud 에서 Text-to-Speech API 키를 만들어 GitHub → Settings → Secrets → Actions 에 등록하세요(docs/apis.md).",
    );
  }
  return key;
}

export interface SpeechRequest {
  text: string;
  /** 예: ko-KR-Chirp3-HD-Kore */
  voiceName: string;
}

export type Synthesize = (request: SpeechRequest) => Promise<Buffer>;

/** 요청 본문. 언어 코드는 목소리 이름 앞부분(ko-KR)에서 가져온다. */
export function speechBody(request: SpeechRequest) {
  return {
    input: { text: request.text },
    voice: { languageCode: request.voiceName.split("-").slice(0, 2).join("-"), name: request.voiceName },
    audioConfig: { audioEncoding: "MP3" },
  };
}

export function createSynthesizer(apiKey: string, fetchImpl: typeof fetch = fetch): Synthesize {
  return async (request) => {
    if (Buffer.byteLength(request.text, "utf8") > GOOGLE_TTS_MAX_BYTES) {
      throw new Error(`내레이션이 너무 깁니다(Google 음성 한 번에 ${GOOGLE_TTS_MAX_BYTES.toLocaleString("ko-KR")}바이트까지).`);
    }
    const response = await fetchImpl(ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify(speechBody(request)),
    });
    const data = (await response.json().catch(() => null)) as {
      audioContent?: string;
      error?: { message?: string; status?: string };
    } | null;
    if (!response.ok) {
      const reason = data?.error ? `${data.error.status ?? ""} ${data.error.message ?? ""}`.trim() : "응답 없음";
      throw new Error(`Google 음성 생성 실패(${response.status}): ${reason.slice(0, 300)}`);
    }
    if (!data?.audioContent) throw new Error("Google 음성 생성 응답에 음성이 없습니다.");
    return Buffer.from(data.audioContent, "base64");
  };
}
