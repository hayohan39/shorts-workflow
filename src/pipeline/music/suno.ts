/** Suno 노래 설명 칸에 들어가는 길이(공백 포함). 공식 한도는 확인하지 못했고, 흔히 말하는 200자에 맞춘다. */
export const SUNO_PROMPT_MAX = 200;

/** 추천 당시의 길이를 사용한다. 실제 영상 길이는 올린 음원이 결정한다. */
export function sunoPrompt(outline: string, style: string | null | undefined, targetSeconds: number): string {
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
  append("길이", `약 ${targetSeconds}초`);
  return text;
}
