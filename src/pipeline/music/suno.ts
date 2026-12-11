// 하박 추천의 Suno 프롬프트: 기획안 목차(outline)가 곧 Suno "노래 설명" 칸에 붙여 넣을 짧은 글이다.
// 대략의 아이디어·느낌·명확한 상황(주문이면 정확한 메뉴, 그 밖엔 정확한 상황)만 담고, 가사·구성은 Suno 에 맡긴다.

/** Suno 노래 설명 칸에 넉넉히 들어가는 길이(공백 포함). */
export const SUNO_PROMPT_MAX = 200;

/** 목차 줄을 이어 붙인 붙여넣기용 한 덩어리. */
export function sunoPrompt(outline: string): string {
  return outline
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" ");
}
