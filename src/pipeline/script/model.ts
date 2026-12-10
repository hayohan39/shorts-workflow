// Claude 모델. 설정 화면에서 바꿀 수 있고, 비워 두면 이 기본값을 쓴다.
//   대본 모델: 기획안을 고른 뒤의 대본 생성(조사 + 글). Haiku 5.5 (입력 $0.10 / 출력 $0.50 per 1M 토큰, 대본 1편 약 $0.06).
//             2026-12-08 Sonnet 5.5 로 올렸다가(1편 약 $0.4) 비용 때문에 12-10 되돌렸다. 글 품질은 프롬프트·참고 사례로 보완한다.
//             설정 화면에서 Sonnet·Opus 로 바꿀 수 있다.
//   보조 모델: 추천·스토리 후보, 하박 제목 짓기·이미지 프롬프트. 자주 돌고 짧아서 가장 싼 Haiku 5.5 ($0.10 / $0.50).
export const DEFAULT_SCRIPT_MODEL = "claude-haiku-5-5";
export const DEFAULT_ASSIST_MODEL = "claude-haiku-5-5";

/** 모델마다 다른 요청 옵션. 설정에서 고른 모델에 맞춰 요청을 만든다. */
export interface ModelProfile {
  /** 웹 검색·읽기 도구 버전. 동적 필터링(_20260209)은 일부 모델에서만 된다. */
  webSearch: "web_search_20260209" | "web_search_20250305";
  webFetch: "web_fetch_20260209" | "web_fetch_20250910";
  /** output_config.effort 를 받는가(Haiku 4.5·Sonnet 4.5 이전은 400). */
  effort: boolean;
  /** 안전 분류기 거절 시 서버 측 대체 모델(fallbacks: "default")을 쓸 수 있는가. */
  fallbacks: boolean;
}

const DYNAMIC_FILTERING = /^claude-(opus-5|opus-4-[678]|sonnet-5|sonnet-4-6|fable-5|mythos-5)/;
const NO_EFFORT = /^claude-(haiku-4|sonnet-4-5|opus-4-[01]|3)/;
const SERVER_FALLBACKS = /^claude-(opus-5-5|opus-5$|sonnet-5-5|fable-5-1)/;

export function modelProfile(model: string): ModelProfile {
  const dynamic = DYNAMIC_FILTERING.test(model);
  return {
    webSearch: dynamic ? "web_search_20260209" : "web_search_20250305",
    webFetch: dynamic ? "web_fetch_20260209" : "web_fetch_20250910",
    effort: !NO_EFFORT.test(model),
    fallbacks: SERVER_FALLBACKS.test(model),
  };
}
