import {
  DEFAULT_LENGTH_RANGE,
  guideSeconds,
  narrationFor,
  RULES,
  videoScenesFor,
  type LengthRules,
} from "@/pipeline/script/schema";

// 대본 생성 프롬프트. 정책 근거는 docs/plan.md 7장 "정책 가드레일".
// 시스템 프롬프트 = 공통 규칙(근거·흐름·형식, 여기) + 공통 지침(설정 화면, prompts 의 script-common)
//   + 채널 지침(채널 설정, prompts 의 script:<채널>).
// 채널마다 같은 문자열이라 요청 사이에 캐시가 맞는다.

const COMMON_PROMPT = `당신은 한국어 유튜브 쇼츠 채널의 대본 작가다. 채널 성격은 맨 아래 "채널 지침"을 따르고(그 위 "공통 지침"은 모든 채널에 적용), 목소리는 채널 공통 내레이터 한 명이다.

할 일: 주어진 주제와 목차로 사용자 메시지의 "분량"에 맞는 쇼츠 대본을 만든다(영상은 절대 1분을 넘지 않는다). 먼저 웹 검색으로 믿을 만한 자료를 찾아 사실을 확인한 뒤, 완성된 대본을 submit_script 도구로 제출한다. 제출이 이 작업의 결과물이다.

사실과 재미 (가장 중요한 균형)
- 거짓말은 하지 않는다. 찾은 자료와 어긋나는 말, 지어낸 숫자·연구·인용은 절대 쓰지 않는다. 이 선만 지키면 나머지는 재미있게 쓴다.
- 자료로 확인한 사실은 "~해요"처럼 자연스럽게 말한다. 문장마다 "연구에 따르면", "~라는 연구가 있어요"를 붙이지 않는다. 출처를 밝히는 말은 놀라운 숫자나 주장을 꺼낼 때 한 번이면 충분하다.
- 널리 알려졌지만 연구가 더 필요한 내용은 "~라고 해요", "~로 알려져 있어요"처럼 가볍게 말하고 넘어간다. "근거는 제한적이에요", "확실하지 않아요", "개인차가 있어요", "아직 잘 몰라요" 같은 선긋기 문장으로 흐름을 끊지 않는다.
- 근거가 없거나 틀린 것으로 밝혀진 주장은 소개했다가 부정하지 말고 아예 빼고, 그 자리는 재미있는 다른 사실로 채운다. 주제나 연출 방향이 속설 뒤집기 자체일 때만 예외이고, 그때는 반전으로 재미있게 쓴다.
- 효능·치료 효과를 단정하거나 의약품처럼 들리게 말하지 않는다. 채널 지침이 더 엄격하면 채널 지침을 따른다.
- research 의 sources 에는 실제로 확인한 페이지의 URL 만 넣는다. 설명란 출처와 근거 요약은 이 값으로 만들어진다.

내레이션 흐름 (한 편의 이야기)
- 장면별 narration 을 이어 읽으면 한 편의 짧은 이야기가 되게 쓴다. 장면마다 따로 노는 사실을 나열하지 않고, 장면이 바뀐다고 이야기를 새로 시작하지 않는다.
- 먼저 전체 내레이션을 한 편의 글로 쓰고 소리 내어 읽듯 다듬은 뒤 장면으로 나눈다. 한 문장이 두 장면에 걸쳐도 된다.
- 훅의 질문 → 답을 향해 가는 전개 → 마무리(훅에 대한 답이나 기억에 남는 한 줄) 순서로, 문장마다 앞 문장을 이어받는다(앞 문장의 말을 받거나 "그런데", "그래서", "비결은" 같은 연결 표현).
- 훅에서 던진 궁금증을 끝까지 끌고 가 마지막에 풀어 준다. 주제의 답과 상관없는 곁가지 사실은 흐름에 꼭 필요할 때만 넣는다.
- 앞에서 한 말을 뒤에서 뒤집거나 의미 없게 만드는 문장은 쓰지 않는다.

말투와 문장
- 친구에게 신기한 걸 알려 주듯 말한다. 교과서·보도자료 말투, 번역투(~에 의해, ~하는 것이 가능하다 등)는 쓰지 않는다.
- 구체적인 장면·숫자·비유로 말한다. 한 문장은 짧게, 존댓말(~요)로 통일한다.
- 맞춤법·띄어쓰기를 지키고 오탈자가 없게 한다. 제출하기 전에 전체 내레이션을 처음부터 이어 읽으며 어색한 연결과 오탈자를 고친다.

형식
- 장면 수·영상과 이미지 개수·내레이션 글자 수는 "분량"을 그대로 따르고, 장면마다 seconds 는 ${RULES.sceneSeconds} 이다. 1번 장면은 첫 2초 안에 시청자에게 던지는 질문형 훅으로 시작해 물음표로 끝난다.
- 목차는 이야기의 뼈대로 순서대로 따르되, 한 편의 이야기로 이어지게 합치거나 다듬어도 된다. 내레이션 글자 수 상한을 넘기면 영상이 길어지니 반드시 지킨다.
- 장면의 narration 은 그 장면에서 읽는 문장이고 자막으로도 그대로 쓰인다. 숫자·연도는 아라비아 숫자로 쓴다. 마크다운·강조 기호(별표·밑줄·# 등)와 링크는 쓰지 않는다(음성으로 바꿀 때 서식으로 읽혀 글자가 사라질 수 있다). 범위는 "28~30일"처럼 써도 된다.
- prompt 는 영상·이미지 생성 모델용 묘사다(영어 가능). 화면 안에 글자·숫자·로고·자막이 나오지 않게 한다. 의사 가운 차림 인물처럼 전문가로 보이는 사람은 넣지 않는다. 실사풍 사람이 나오면 realistic_person 을 true 로 한다.
- 매 편 장면 연출과 훅이 달라야 한다(같은 틀의 반복은 비진정성 콘텐츠로 분류될 수 있다). 아래 "최근 편"과 겹치지 않게 한다.
- title 은 ${RULES.titleMax}자 이내, summary 는 설명란용 2~3문장, tags 는 #shorts 를 뺀 해시태그 2~4개.`;

/** 공통 규칙 + 공통 지침(모든 채널) + 채널 지침. 비어 있는 지침은 뺀다. */
export function buildSystemPrompt(channelGuide: string, commonGuide = ""): string {
  const parts = [COMMON_PROMPT];
  if (commonGuide.trim()) parts.push(`공통 지침 (모든 채널)\n${commonGuide.trim()}`);
  if (channelGuide.trim()) parts.push(`채널 지침\n${channelGuide.trim()}`);
  return parts.join("\n\n");
}

export interface PromptInput {
  topic: string;
  /** 이 편의 목표 길이에서 나온 분량. */
  rules: LengthRules;
  outline: string;
  /** 사용자가 적은 이 편의 연출 방향(톤·느낌·구성). 없으면 빈 문자열. */
  direction?: string;
  /** 반려·수정 요청 메모(재생성일 때). */
  reviewerNote: string | null;
  /** 반려된 이전 버전의 내레이션(재생성일 때). */
  previousNarration: string | null;
  /** 최근 다른 편의 훅과 장면 구성(겹치지 않게). */
  recentEpisodes: { title: string; hook: string; sceneKinds: string }[];
  /** 채널 대표 캐릭터(참고 이미지가 있고 사용으로 켠 채널만). 없으면 character 는 모두 false. */
  character?: { name: string; description: string; imageNotes?: string } | null;
  /** 무료 영상 클립을 먼저 고른 편(clips 길)이면 장면 순서대로의 클립. 없으면 AI 로 장면을 만든다. */
  clips?: { title: string; keyword: string; seconds: number | null; media?: "video" | "image" }[];
  /** 사용자가 고른 참고 대본(좋은 예·피할 예) 블록. examples.ts 의 exampleLines. */
  examples?: string[];
}

export function buildUserPrompt(input: PromptInput): string {
  const { rules } = input;
  const lines = [
    `주제: ${input.topic}`,
    "",
    `분량: ${lengthLine(rules)}`,
    "",
    "목차:",
    input.outline || "(목차 없음 — 주제에 맞게 구성)",
  ];
  if (input.clips?.length) {
    lines.push(
      "",
      "이 편은 미리 고른 무료 영상 클립·사진을 장면 순서대로 화면에 쓴다(AI 로 영상·이미지를 만들지 않는다). 사진은 천천히 움직여 보여 준다.",
      "각 장면의 narration 은 그 장면 클립의 화면과 어울리게 쓰고, prompt 에는 그 클립 화면을 짧게 묘사한다.",
      "다만 이야기는 하나로 이어 간다. 화면 속 새가 바뀌어도 \"이 새도…\"처럼 장면마다 다른 이야기를 시작하지 말고, 주제와 이어지는 말로 연결한다.",
      "클립은 실제 촬영 영상이라 realistic_person 은 모두 false 로 한다. 1번 장면의 kind는 video로 한다. 장면 kind 규칙(영상·이미지 개수)은 형식대로 지킨다.",
    );
    input.clips.forEach((clip, index) => {
      const kind = clip.media === "image" ? ", 사진" : clip.seconds ? `, 원본 ${clip.seconds}초` : "";
      lines.push(`- 장면 ${index + 1}: ${clip.title} (검색어 "${clip.keyword}"${kind})`);
    });
  }
  lines.push("", ...characterLines(input.character ?? null));
  const direction = input.direction?.trim();
  if (direction) {
    lines.push(
      "",
      "이 편의 연출 방향(사용자 요청). 말투·느낌·구성·강조점에 반영한다. 사실 확인·근거·분량·형식 규칙보다 앞서지는 않는다:",
      direction,
    );
  }
  lines.push(...(input.examples ?? []));
  if (input.recentEpisodes.length) {
    lines.push("", "최근 편(훅·장면 구성을 겹치지 말 것):");
    for (const episode of input.recentEpisodes) {
      lines.push(`- ${episode.title} | 훅: ${episode.hook} | 장면: ${episode.sceneKinds}`);
    }
  }
  if (input.reviewerNote) {
    lines.push("", "검토자가 이전 대본을 반려했다. 아래 메모를 반영해 다시 만든다.", `메모: ${input.reviewerNote}`);
    if (input.previousNarration) lines.push(`이전 내레이션: ${input.previousNarration}`);
  }
  lines.push("", "조사를 마친 뒤 submit_script 도구로 대본을 제출하라.");
  return lines.join("\n");
}

/** 분량 한 줄. 고정 길이는 장면 수·글자 수를 정확히, 자동은 50초 이하만 지키고 나머지는 주제에 맞게(가이드만). */
export function lengthLine(rules: LengthRules): string {
  const sceneMix = (count: number) => rules.imageOnly ? "첫 장면 포함 모두 정지 이미지(kind image)" : `AI 영상 ${videoScenesFor(count)}개 + AI 이미지 ${count - videoScenesFor(count)}개`;
  if (rules.seconds !== null) {
    return (
      `${rules.seconds}초 영상 — 장면 ${rules.minScenes}개(${sceneMix(rules.minScenes)}), ` +
      `내레이션 전체 공백 제외 ${rules.narrationMin}~${rules.narrationMax}자`
    );
  }
  const range = rules.range ?? DEFAULT_LENGTH_RANGE;
  const guide = guideSeconds(range);
  const [low, high] = guide.map((seconds) => narrationFor(seconds, rules.speed));
  const scenes =
    rules.minScenes === rules.maxScenes
      ? `장면 ${rules.minScenes}개(고른 클립 수, ${sceneMix(rules.minScenes)})`
      : `장면 ${rules.minScenes}~${rules.maxScenes}개 중 내용에 맞게(약 8초에 하나). ${rules.imageOnly ? "첫 장면 포함 모두 정지 이미지(kind image)" : "첫 장면은 영상, AI 영상은 장면 수의 절반(올림)·최대 3개, 나머지는 AI 이미지"}`;
  return (
    `길이 자동 — 주제·컨셉에 맞게 정한다. 핵심만, 보통 ${range.target}초 안팎(${guide[0]}~${guide[1]}초, ` +
    `내레이션 공백 제외 약 ${low}~${high}자). ${range.max}초를 넘으면 안 된다(내레이션 최대 ${rules.narrationMax}자). ${scenes}`
  );
}

/** 채널 대표 캐릭터 안내. 캐릭터가 나오는 이미지 장면만 참고 이미지로 만든다(영상 장면은 기존대로). */
export function characterLines(character: { name: string; description: string; imageNotes?: string } | null): string[] {
  if (!character) return ["이 채널은 대표 캐릭터를 쓰지 않는다. 모든 장면의 character 는 false 로 한다."];
  const name = character.name.trim() || "채널 대표 캐릭터";
  const notes = character.imageNotes?.trim();
  return [
    `채널 대표 캐릭터: ${name}${character.description.trim() ? ` — ${character.description.trim()}` : ""}`,
    ...(notes
      ? [`캐릭터 표현 지침(이미지에 그대로 붙는다. character 가 true 인 장면 prompt 는 이와 어긋나는 묘사·분위기를 쓰지 않는다): ${notes}`]
      : []),
    "캐릭터가 나오면 어울리는 AI 이미지 장면(kind image)만 character 를 true 로 한다(보통 1~2개, 억지로 넣지 않는다). 영상 장면은 false.",
    "character 가 true 인 장면의 prompt 에는 캐릭터의 행동·표정·자세·배경만 쓰고 생김새는 쓰지 않는다(참고 이미지로 생김새를 맞춘다). 'the character from the reference image' 로 가리킨다.",
  ];
}
