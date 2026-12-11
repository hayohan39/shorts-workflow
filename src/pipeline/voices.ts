// 내레이션 목소리와 음성 모델: Google Chirp 3 HD(Cloud Text-to-Speech 직접 호출). 월 100만 자까지 무료(그 안에서만 쓴다).
//   목소리 30개는 언어마다 같은 이름(ko-KR-Chirp3-HD-<이름>). 성격 설명은 Google 의 목소리 소개를 옮긴 것이다.
//   2026-12-11 ElevenLabs(ManyMotions 편집 에이전트 경유)는 ManyMotions 와 함께 뺐다. 예전 ElevenLabs 내레이션 파일은 그대로 재생된다.
// 목소리는 설정 화면의 "목소리 미리 듣기"에서 들어 보고 고른다.

export type VoiceProvider = "google";

export interface Voice {
  id: string;
  name: string;
  provider: VoiceProvider;
  gender: "여성" | "남성";
  tone: string;
}

const chirp = (name: string, gender: Voice["gender"], tone: string): Voice => ({
  id: `ko-KR-Chirp3-HD-${name}`,
  name,
  provider: "google",
  gender,
  tone,
});

const CHIRP_VOICES: Voice[] = [
  chirp("Kore", "여성", "단단하고 또렷함"),
  chirp("Aoede", "여성", "산뜻하고 가벼움"),
  chirp("Achernar", "여성", "부드러움"),
  chirp("Autonoe", "여성", "밝음"),
  chirp("Callirrhoe", "여성", "편안함"),
  chirp("Despina", "여성", "매끄러움"),
  chirp("Erinome", "여성", "맑음"),
  chirp("Gacrux", "여성", "성숙함"),
  chirp("Laomedeia", "여성", "경쾌함"),
  chirp("Leda", "여성", "앳됨"),
  chirp("Pulcherrima", "여성", "적극적"),
  chirp("Sulafat", "여성", "따뜻함"),
  chirp("Vindemiatrix", "여성", "다정함"),
  chirp("Zephyr", "여성", "밝음"),
  chirp("Charon", "남성", "정보 전달형"),
  chirp("Achird", "남성", "친근함"),
  chirp("Algenib", "남성", "거친 목소리"),
  chirp("Algieba", "남성", "매끄러움"),
  chirp("Alnilam", "남성", "단단함"),
  chirp("Enceladus", "남성", "숨소리 섞인"),
  chirp("Fenrir", "남성", "들뜬"),
  chirp("Iapetus", "남성", "맑음"),
  chirp("Orus", "남성", "단단함"),
  chirp("Puck", "남성", "경쾌함"),
  chirp("Rasalgethi", "남성", "정보 전달형"),
  chirp("Sadachbia", "남성", "활기참"),
  chirp("Sadaltager", "남성", "박식한 느낌"),
  chirp("Schedar", "남성", "고른 톤"),
  chirp("Umbriel", "남성", "편안함"),
  chirp("Zubenelgenubi", "남성", "캐주얼"),
];

export const VOICES: readonly Voice[] = CHIRP_VOICES;

export const VOICE_MODELS = [
  { id: "chirp3-hd", label: "Google Chirp 3 HD (무료 한도 안)", provider: "google" },
] as const satisfies readonly { id: string; label: string; provider: VoiceProvider }[];
export type VoiceModel = (typeof VOICE_MODELS)[number]["id"];

export const DEFAULT_VOICE_MODEL: VoiceModel = "chirp3-hd";
export const DEFAULT_VOICE_ID = CHIRP_VOICES[0].id;
/** Chirp 3 HD 월 무료 글자 수. 이 안에서만 만든다(넘으면 100만 자당 $30). */
export const GOOGLE_FREE_CHARS = 1_000_000;

export function findVoice(id: string | null | undefined): Voice | null {
  return VOICES.find((voice) => voice.id === id) ?? null;
}

export function isVoiceModel(value: unknown): value is VoiceModel {
  return VOICE_MODELS.some((model) => model.id === value);
}

export function voiceProvider(model: VoiceModel): VoiceProvider {
  return VOICE_MODELS.find((item) => item.id === model)!.provider;
}

/** 후보 중 이 모델의 제공처에 맞는 첫 목소리. 없으면 그 제공처의 기본 목소리. */
export function pickVoice(model: VoiceModel, ...candidates: (string | null | undefined)[]): Voice {
  const provider = voiceProvider(model);
  for (const id of candidates) {
    const voice = findVoice(id);
    if (voice?.provider === provider) return voice;
  }
  return findVoice(DEFAULT_VOICE_ID)!;
}

export function voiceLabel(voice: Voice): string {
  return `Chirp ${voice.name} · ${voice.gender} · ${voice.tone}`;
}
