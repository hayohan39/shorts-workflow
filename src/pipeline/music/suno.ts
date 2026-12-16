/** Suno 노래 설명 칸에 들어가는 길이(공백 포함). 공식 한도는 확인하지 못했고, 흔히 말하는 200자에 맞춘다. */
export const SUNO_PROMPT_MAX = 200;

/** 쇼츠에 쓸 노래 길이(Suno 는 길이를 정확히 맞추지 않아 글로 요청한다). 영상은 1분을 넘지 않는다. */
export const SUNO_LENGTH = "약 40초(최소 30초, 최대 1분)";

export function sunoPrompt(outline: string, style?: string | null): string {
  let text = outline
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" ");
  const append = (label: string, value: string | null | undefined) => {
    const part = value?.trim();
    if (!part || text.includes(part)) return;
    text = text ? `${text}${/[.!?。…"”]$/.test(text) ? "" : "."} ${label}: ${part}` : `${label}: ${part}`;
  };
  append("느낌", style);
  append("길이", SUNO_LENGTH);
  return text;
}
