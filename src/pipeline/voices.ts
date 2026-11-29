// 내레이션 목소리와 음성 모델. 모델이 제공처를 정하고, 목소리는 그 제공처의 것만 고를 수 있다.
//   - Google Chirp 3 HD (기본, 2026-11-29~): Cloud Text-to-Speech 를 직접 부른다. 월 100만 자까지 무료(그 안에서만 쓴다).
//     목소리 30개는 언어마다 같은 이름(ko-KR-Chirp3-HD-<이름>). 성격 설명은 Google 의 목소리 소개를 옮긴 것이다.
//   - ElevenLabs (ManyMotions 영상 편집 에이전트 경유): 2026-10-14 조회한 한국어 목소리. 목록 조회도 크레딧(약 20)이 들어
//     여기에 둔다. 2026-11-29 ManyMotions 쪽 에이전트 장애로 쓸 수 없어 기본에서 내렸다(복구되면 고를 수 있다).
// 목소리는 Google Cloud 문서(Chirp 3 HD)·ManyMotions·ElevenLabs 웹에서 미리 들어 보고 고른다.

export type VoiceProvider = "google" | "elevenlabs";

export interface Voice {
  id: string;
  name: string;
  provider: VoiceProvider;
  gender: "여성" | "남성";
  age?: "젊음" | "중년" | "노년";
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

const eleven = (id: string, name: string, gender: Voice["gender"], age: Voice["age"], tone: string): Voice => ({
  id,
  name,
  provider: "elevenlabs",
  gender,
  age,
  tone,
});

const ELEVEN_VOICES: Voice[] = [
  eleven("5n5gqmaQi9Ewevrz7bOS", "Sian", "여성", "젊음", "부드럽고 선명, 내레이션"),
  eleven("F9mMsBUFaCLedtYXXjLD", "Leejin", "여성", "젊음", "따뜻하고 전문적, 광고·오디오북"),
  eleven("5I7B1di44aCL15NkP0jn", "Kanna", "여성", "젊음", "친구 같은 친근한 톤"),
  eleven("hWXqitL3DEOLD49pgNWR", "Ruach", "여성", "중년", "감성적이고 따뜻함, 오디오북"),
  eleven("nbrxrAz3eYm9NgojrmFK", "Min-joon", "남성", "젊음", "중립적, 유튜브 스토리텔링"),
  eleven("v1jVu1Ky28piIPEJqRrm", "David", "남성", "젊음", "따뜻하고 절제된 내레이션"),
  eleven("sQ3a15DhENXU8pKTHlcc", "Mr. K", "남성", "젊음", "차분하고 권위 있는 중저음"),
  eleven("hjCvGtSCRPyjYwe2lDf1", "Juan", "남성", "중년", "깊고 전문적, 교육·뉴스"),
  eleven("pb3lVZVjdFWbkhPKlelB", "Harry Kim", "남성", "중년", "차분한 대화체, 팟캐스트"),
  eleven("H9ihk5yaEtJLXjhBgRaF", "Jay Lee", "남성", "중년", "다큐·튜토리얼 (multilingual_v2 권장)"),
  eleven("wzMVIc8FAFmgMxFpN0uM", "Deokpal", "남성", "중년", "거칠고 남성적"),
  eleven("UmYoqGlufKxhJ6NCx5Mv", "Jang Ho", "남성", "노년", "허스키, 캐릭터용"),
];

export const VOICES: readonly Voice[] = [...CHIRP_VOICES, ...ELEVEN_VOICES];

export const VOICE_MODELS = [
  { id: "chirp3-hd", label: "Google Chirp 3 HD (무료 한도 안, 기본)", provider: "google" },
  { id: "eleven_v3", label: "ElevenLabs v3 (ManyMotions, 감정 표현)", provider: "elevenlabs" },
  { id: "eleven_multilingual_v2", label: "ElevenLabs Multilingual v2 (ManyMotions, 발음 안정)", provider: "elevenlabs" },
] as const satisfies readonly { id: string; label: string; provider: VoiceProvider }[];
export type VoiceModel = (typeof VOICE_MODELS)[number]["id"];

export const DEFAULT_VOICE_MODEL: VoiceModel = "chirp3-hd";
export const DEFAULT_VOICE_ID = CHIRP_VOICES[0].id;
const DEFAULT_ELEVEN_VOICE_ID = ELEVEN_VOICES[0].id;

/** ElevenLabs 내레이션 1회 예상 크레딧: 에이전트 지시 5 + ElevenLabs 생성 75 (2026-10-14 실측 80). */
export const NARRATION_CREDITS = 80;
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

/** 내레이션 1회 예상 ManyMotions 크레딧(Google 은 0). */
export function narrationCredits(model: VoiceModel): number {
  return voiceProvider(model) === "google" ? 0 : NARRATION_CREDITS;
}

/** 후보 중 이 모델의 제공처에 맞는 첫 목소리. 없으면 그 제공처의 기본 목소리. */
export function pickVoice(model: VoiceModel, ...candidates: (string | null | undefined)[]): Voice {
  const provider = voiceProvider(model);
  for (const id of candidates) {
    const voice = findVoice(id);
    if (voice?.provider === provider) return voice;
  }
  return findVoice(provider === "google" ? DEFAULT_VOICE_ID : DEFAULT_ELEVEN_VOICE_ID)!;
}

export function voiceLabel(voice: Voice): string {
  const who = voice.age ? `${voice.gender}·${voice.age}` : voice.gender;
  return `${voice.provider === "google" ? "Chirp" : "ElevenLabs"} ${voice.name} · ${who} · ${voice.tone}`;
}
