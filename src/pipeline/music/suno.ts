// 하박 추천의 Suno 프롬프트: 기획안 목차(outline) + 재치 포인트(hook, 화면의 💡) + 느낌(style) + 길이를 이어 붙인 짧은 글을
// Suno "노래 설명" 칸에 그대로 붙여 넣는다. 대략의 아이디어·느낌·명확한 상황(주문이면 정확한 메뉴, 그 밖엔 정확한 상황)과
// 이 노래를 재밌게 만드는 한 가지 반전만 담고, 가사·구성은 Suno 에 맡긴다.

/** Suno 노래 설명 칸에 들어가는 길이(공백 포함). 공식 한도는 확인하지 못했고, 흔히 말하는 200자에 맞춘다. */
export const SUNO_PROMPT_MAX = 200;

/** 쇼츠에 쓸 노래 길이(Suno 는 길이를 정확히 맞추지 않아 글로 요청한다). 영상은 1분을 넘지 않는다. */
export const SUNO_LENGTH = "약 40초(최소 30초, 최대 1분)";

/**
 * 붙여넣기용 한 덩어리: 목차 줄을 잇고 "재치 포인트: …", "느낌: …", "길이: …" 를 차례로 덧붙인다.
 * 목차에 이미 같은 글이 있으면 다시 붙이지 않는다(예전 기획안에는 목차에 재치가 섞여 있기도 하다).
 */
export function sunoPrompt(outline: string, extra: { hook?: string | null; style?: string | null } = {}): string {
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
  append("재치 포인트", extra.hook);
  append("느낌", extra.style);
  append("길이", SUNO_LENGTH);
  return text;
}
