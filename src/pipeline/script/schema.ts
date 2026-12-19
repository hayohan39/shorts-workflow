// 대본 형식 (docs/plan.md 2장 "쇼츠 포맷 규격").
// Claude 는 submit_script 도구로 이 형식을 제출하고(strict 스키마), 길이·개수처럼 스키마로
// 표현할 수 없는 규칙은 validateScript 가 검사한다.

export type EvidenceLevel = "strong" | "limited" | "none";
export type SceneKind = "video" | "image";

export interface ResearchItem {
  claim: string;
  evidence: EvidenceLevel;
  sources: { title: string; url: string }[];
}

export interface Scene {
  no: number;
  kind: SceneKind;
  seconds: number;
  /** 이 장면에서 읽는 내레이션(= 자막). */
  narration: string;
  /** 영상·이미지 생성 프롬프트. 글자를 넣지 않는다. */
  prompt: string;
  /** 실사풍 사람이 나오는가 → AI 합성 콘텐츠 공개 표시. */
  realistic_person: boolean;
  /** 채널 대표 캐릭터가 나오는 이미지 장면인가 → 참고 이미지로 만든다. 예전 대본에는 없다(false). */
  character?: boolean;
}

/** Claude 가 제출하는 형태. */
export interface ScriptSubmission {
  research: ResearchItem[];
  scenes: Scene[];
  title: string;
  summary: string;
  tags: string[];
}

/** DB 에 저장하는 형태. */
export interface ScriptDraft {
  research: ResearchItem[];
  scenes: Scene[];
  narration: string;
  title: string;
  description: string;
  tags: string[];
  needsAiDisclosure: boolean;
}

export interface Problem {
  field: string;
  message: string;
}

export const RULES = {
  /** 장면마다 생성하는 영상·이미지 길이(초). 화면에 보이는 길이는 내레이션에 맞춰 늘어난다(compose/timeline.ts). */
  sceneSeconds: 5,
  titleMax: 40,
  tagsMin: 3,
  tagsMax: 5,
} as const;

/** 고를 수 있는 영상 길이(초). */
/** 에피소드마다 대본 생성 때 같이 보내는 연출 방향의 최대 길이(episodes.script_direction). */
export const DIRECTION_MAX = 500;

/** 저장할 수 있는 영상 길이(초): 20~55초, 5초 단위. 채널마다 이 안에서 최소·적정·최대를 고른다(LengthRange). */
export const TARGET_SECONDS = [20, 25, 30, 35, 40, 45, 50, 55] as const;

/** 채널 설정의 영상 길이 범위(초). 적정은 길이 "자동"일 때 맞추는 길이, 최소·최대는 고를 수 있는 길이와 자동 길이의 범위. */
export interface LengthRange {
  min: number;
  target: number;
  max: number;
}
/** 채널 값이 없을 때(테스트·예전 호출)와 새 채널의 기본값. */
export const DEFAULT_LENGTH_RANGE: LengthRange = { min: 20, target: 30, max: 50 };
/** 기본 범위의 최대 길이(초). */
export const MAX_TARGET_SECONDS = DEFAULT_LENGTH_RANGE.max;

export function isLengthRange(range: LengthRange): boolean {
  return (
    [range.min, range.target, range.max].every(isTargetSeconds) && range.min <= range.target && range.target <= range.max
  );
}

/** 이 범위에서 고를 수 있는 길이(최소~최대, 5초 단위). */
export function targetOptions(range: LengthRange = DEFAULT_LENGTH_RANGE): number[] {
  return TARGET_SECONDS.filter((seconds) => seconds >= range.min && seconds <= range.max);
}

/** 길이 자동일 때 프롬프트에 주는 가이드(강제하지 않음): 적정 길이 앞뒤 5초, 범위 안에서. */
export function guideSeconds(range: LengthRange = DEFAULT_LENGTH_RANGE): [number, number] {
  return [Math.max(range.min, range.target - 5), Math.min(range.max, range.target + 5)];
}
/** 완성 영상이 이 길이를 넘으면 합성·업로드에서 막는다(쇼츠 1분 미만 안전선. 실제 읽는 속도가 흔들려도 막히지 않게 목표보다 넉넉히). */
export const MAX_VIDEO_SECONDS = 59.5;
/**
 * 내레이션 읽는 속도(공백 제외 글자/초, 1배속). 2026-12 실측: Google Chirp 3 HD 최근 13편 평균 약 5.5자/초
 * (예전 값 4.4 는 ElevenLabs 기준이라 "30초" 대본이 약 24초로 나왔다). 넘치지 않게 조금 낮춰 잡는다.
 * 글자 수 기준을 길이로 바꾸는 데만 쓰고, 실제 길이는 합성 때 내레이션 파일을 재서 확인한다.
 */
export const CHARS_PER_SECOND = 5.4;
/** 채널 설정의 내레이션 배속: 1.0~1.5, 0.1 단위. 합성 때 적용하고, 같은 길이에 더 읽으니 대본 글자 수 기준에도 곱한다. */
export const NARRATION_SPEED = { min: 1, max: 1.5, step: 0.1, default: 1 } as const;

export function isNarrationSpeed(value: unknown): value is number {
  return (
    typeof value === "number" &&
    value >= NARRATION_SPEED.min &&
    value <= NARRATION_SPEED.max + 1e-9 &&
    Math.abs(value * 10 - Math.round(value * 10)) < 1e-9
  );
}

/** 마지막 장면 뒤에 두는 여유(초). 말이 끝나자마자 영상이 끊기지 않게(compose/timeline.ts). */
export const TAIL_SECONDS = 0.4;

export function isTargetSeconds(value: unknown): value is (typeof TARGET_SECONDS)[number] {
  return TARGET_SECONDS.includes(value as (typeof TARGET_SECONDS)[number]);
}

/**
 * 범위 밖에 저장된 길이(예전 기획안의 55초, 채널 범위를 줄이기 전의 값 등)를 그 범위의 가장 가까운 길이로(5초 단위). null(자동)은 그대로.
 * 기획안 → 쇼츠 만들기와 길이 고르기 기본값에 쓴다(범위를 줄여도 예전 기획안이 막히거나 "자동"으로 바뀌지 않게).
 */
export function fitTargetSeconds(seconds: number | null, range: LengthRange = DEFAULT_LENGTH_RANGE): number | null {
  if (seconds === null) return null;
  return Math.min(range.max, Math.max(range.min, Math.round(seconds / 5) * 5));
}

/** 화면에서 받은 길이: 빈 값이면 자동(null), 아니면 숫자(검사는 저장하는 쪽에서). */
export function parseTargetSeconds(value: FormDataEntryValue | null): number | null {
  const text = String(value ?? "").trim();
  return text === "" || text === "auto" ? null : Number(text);
}

/** 길이 자동일 때 장면 수 범위: 최소 4개, 최대는 채널 최대 길이에 장면 약 8.5초에 하나(50초면 6개). */
export const AUTO_MIN_SCENES = 4;
export const autoMaxScenes = (range: LengthRange = DEFAULT_LENGTH_RANGE) => Math.max(AUTO_MIN_SCENES, Math.round(range.max / 8.5));
export const AUTO_MAX_SCENES = autoMaxScenes();
/** 기본 범위의 자동 길이 가이드(25~35초). */
export const AUTO_GUIDE_SECONDS = guideSeconds();
/** 길이 자동일 때 이보다 짧으면 경고만(약 15초). */
const AUTO_NARRATION_MIN = 60;

/**
 * 대본 분량: 장면 수 범위, 내레이션 글자 수.
 * seconds 가 null 이면 자동: 주제·컨셉에 맞게 Claude 가 길이와 장면 수(4~6)를 정하고, 지킬 것은 50초 이하 하나.
 */
export interface LengthRules {
  /** 새 생성형 대본은 이미지 전용. 기존 혼합 대본과 편집형의 형식은 유지한다. */
  imageOnly?: boolean;
  seconds: number | null;
  minScenes: number;
  maxScenes: number;
  narrationMin: number;
  narrationMax: number;
  /** 채널 내레이션 배속(1이면 생략). 글자 수 기준이 이만큼 늘어난다. */
  speed?: number;
  /** 채널 길이 범위(기본 범위면 생략). 자동 길이의 가이드·상한이 여기서 나온다. */
  range?: LengthRange;
}

/** 장면 수에 따른 AI 영상 장면 수: 절반(올림), 최대 3개(비용이 큰 쪽). 나머지는 AI 이미지. */
export function videoScenesFor(scenes: number): number {
  return Math.min(3, Math.ceil(scenes / 2));
}

/** 이 길이(초) 영상에 들어가는 내레이션 글자 수(공백 제외). 배속이면 같은 시간에 그만큼 더 읽는다. */
export const narrationFor = (seconds: number, speed = 1) => Math.floor((seconds - TAIL_SECONDS) * CHARS_PER_SECOND * speed);

/**
 * 고정 길이: 장면은 약 8.5초에 하나(최소 4개), 내레이션은 (길이 − 끝 여유) × 읽는 속도가 상한, 그 85% 가 하한.
 * 자동(null): 장면 4~6개, 내레이션은 50초 상한만. options.scenes 를 주면(편집형: 고른 클립 수) 장면 수를 그 수로 고정한다.
 */
export function lengthRules(
  seconds: number | null,
  options: { scenes?: number; speed?: number; range?: LengthRange } = {},
): LengthRules {
  const range = options.range ?? DEFAULT_LENGTH_RANGE;
  const extra = {
    ...(options.speed && options.speed !== 1 ? { speed: options.speed } : {}),
    ...(options.range && !sameRange(options.range, DEFAULT_LENGTH_RANGE) ? { range: options.range } : {}),
  };
  if (seconds === null) {
    return {
      seconds: null,
      minScenes: options.scenes ?? AUTO_MIN_SCENES,
      maxScenes: options.scenes ?? autoMaxScenes(range),
      narrationMin: AUTO_NARRATION_MIN,
      narrationMax: narrationFor(range.max, options.speed),
      ...extra,
    };
  }
  const scenes = options.scenes ?? Math.max(4, Math.round(seconds / 8.5));
  const narrationMax = narrationFor(seconds, options.speed);
  return { seconds, minScenes: scenes, maxScenes: scenes, narrationMin: Math.round(narrationMax * 0.85), narrationMax, ...extra };
}

const sameRange = (a: LengthRange, b: LengthRange) => a.min === b.min && a.target === b.target && a.max === b.max;

/** 이 대본이 넘으면 안 되는 길이(초): 채널 최대 길이, 고정 길이가 그보다 길면 그 길이. */
export function hardMaxSeconds(rules: Pick<LengthRules, "seconds" | "range">): number {
  return Math.max(rules.seconds ?? 0, (rules.range ?? DEFAULT_LENGTH_RANGE).max);
}

/** "35초" 또는 "자동". */
export function lengthLabel(seconds: number | null): string {
  return seconds === null ? "길이 자동" : `${seconds}초`;
}

/** 장면 수 "5개" 또는 "4~7개". */
export function sceneRangeLabel(rules: Pick<LengthRules, "minScenes" | "maxScenes">): string {
  return rules.minScenes === rules.maxScenes ? `${rules.minScenes}개` : `${rules.minScenes}~${rules.maxScenes}개`;
}

/** 이 글자 수를 넘으면 완성 영상이 50초를 넘을 수 있다(저장을 막는다). 1배속 기준, 배속이면 narrationFor(50, 배속). */
export const NARRATION_HARD_MAX = narrationFor(MAX_TARGET_SECONDS);

/** submit_script 도구의 입력 스키마 (strict: 모든 객체에 additionalProperties: false). */
export const submissionSchema = (imageOnly: boolean) => ({
  type: "object",
  properties: {
    research: {
      type: "array",
      description: "목차 항목별 근거. 근거가 없으면 evidence 를 none 으로 두고 sources 는 빈 배열.",
      items: {
        type: "object",
        properties: {
          claim: { type: "string", description: "대본에서 말하는 주장 한 문장" },
          evidence: { type: "string", enum: ["strong", "limited", "none"] },
          sources: {
            type: "array",
            items: {
              type: "object",
              properties: { title: { type: "string" }, url: { type: "string" } },
              required: ["title", "url"],
              additionalProperties: false,
            },
          },
        },
        required: ["claim", "evidence", "sources"],
        additionalProperties: false,
      },
    },
    scenes: {
      type: "array",
      description: "사용자 메시지의 분량대로. 1번은 질문형 훅, 각 5초.",
      items: {
        type: "object",
        properties: {
          no: { type: "integer" },
          kind: { type: "string", enum: imageOnly ? ["image"] : ["video", "image"] },
          seconds: { type: "integer" },
          narration: { type: "string", description: "이 장면의 내레이션(자막으로도 그대로 쓰임)" },
          prompt: { type: "string", description: "영상·이미지 생성 프롬프트(영어 가능). 화면에 글자·숫자·로고 금지" },
          realistic_person: { type: "boolean", description: "실사풍 사람이 등장하면 true" },
          character: {
            type: "boolean",
            description: "채널 대표 캐릭터가 나오는 이미지 장면이면 true(캐릭터가 없으면 모두 false)",
          },
        },
        required: ["no", "kind", "seconds", "narration", "prompt", "realistic_person", "character"],
        additionalProperties: false,
      },
    },
    title: { type: "string", description: "유튜브 제목, 40자 이내" },
    summary: { type: "string", description: "설명란 요약 2~3문장 (출처·고지는 시스템이 덧붙임)" },
    tags: { type: "array", items: { type: "string" }, description: "#shorts 를 뺀 해시태그 2~4개" },
  },
  required: ["research", "scenes", "title", "summary", "tags"],
  additionalProperties: false,
} as const);

const compact = (text: string) => text.replace(/\s+/g, " ").trim();

/** 공백을 뺀 글자 수 (내레이션 길이 기준). */
export function countChars(text: string): number {
  return [...text.replace(/\s/g, "")].length;
}

function normalizeTag(tag: string): string {
  const bare = tag.trim().replace(/^#+/, "").replace(/\s+/g, "");
  return bare ? `#${bare}` : "";
}

/** 출처 목록과 채널의 끝 문구(고지, 없으면 생략)를 붙인 설명란. */
export function buildDescription(summary: string, research: ResearchItem[], footer = ""): string {
  const seen = new Set<string>();
  const sources: string[] = [];
  for (const item of research) {
    for (const source of item.sources) {
      if (!isWebUrl(source.url) || seen.has(source.url)) continue;
      seen.add(source.url);
      sources.push(`- ${compact(source.title)}: ${source.url}`);
    }
  }
  const lines = [compact(summary), "", "출처", ...(sources.length ? sources : ["- (확인된 출처 없음)"])];
  return (footer.trim() ? [...lines, "", footer.trim()] : lines).join("\n");
}

const isWebUrl = (url: string) => /^https?:\/\//i.test(url.trim());

/**
 * 제출된 대본을 저장 형태로 바꾼다. 해시태그는 #shorts 를 맨 앞에 두고 최대 5개.
 * 출처는 http(s) 링크만 남긴다(웹 조사 중 들어온 javascript: 같은 링크가 화면에 노출되지 않게).
 */
export function toDraft(submission: ScriptSubmission, descriptionFooter = ""): ScriptDraft {
  const research = submission.research.map((item) => ({
    ...item,
    sources: item.sources.filter((source) => isWebUrl(source.url)).map((source) => ({ ...source, url: source.url.trim() })),
  }));
  const scenes = [...submission.scenes]
    .sort((a, b) => a.no - b.no)
    .map((scene, index) => ({
      ...scene,
      no: index + 1,
      narration: compact(scene.narration),
      prompt: compact(scene.prompt),
      // 캐릭터 참고는 이미지 장면만(영상 장면은 아직 참고 이미지를 쓰지 않는다).
      character: scene.kind === "image" && scene.character === true,
    }));
  const tags = ["#shorts", ...submission.tags.map(normalizeTag)].filter((tag, index, all) => tag && all.indexOf(tag) === index);
  return {
    research,
    scenes,
    narration: scenes.map((scene) => scene.narration).join(" "),
    title: compact(submission.title),
    description: buildDescription(submission.summary, research, descriptionFooter),
    tags: tags.slice(0, RULES.tagsMax),
    needsAiDisclosure: scenes.some((scene) => scene.realistic_person),
  };
}

/**
 * 규칙 검사.
 * errors: 다음 단계(장면 생성)가 깨지는 문제 → Claude 에게 고치게 하거나 저장을 막는다.
 * warnings: 사람이 보고 판단할 문제 → 검토 화면에 표시.
 */
export function validateScript(draft: ScriptDraft, rules: LengthRules, preservedScenes?: Scene[]): { errors: Problem[]; warnings: Problem[] } {
  const errors: Problem[] = [];
  const warnings: Problem[] = [];
  const { scenes } = draft;

  if (scenes.length < rules.minScenes || scenes.length > rules.maxScenes) {
    errors.push({
      field: "scenes",
      message: `${lengthLabel(rules.seconds)} 영상은 장면이 ${rules.minScenes === rules.maxScenes ? "정확히 " : ""}${sceneRangeLabel(rules)}여야 합니다(현재 ${scenes.length}개).`,
    });
  }
  const videos = scenes.filter((scene) => scene.kind === "video").length;
  const images = scenes.filter((scene) => scene.kind === "image").length;
  // 직접 수정에서는 영상 일부를 이미지로 바꾼 수정본도 기존 장면 구성을 유지한다.
  const wantVideos = preservedScenes
    ? preservedScenes.filter((scene) => scene.kind === "video").length
    : rules.imageOnly ? 0 : videoScenesFor(scenes.length);
  if (videos !== wantVideos || images !== scenes.length - wantVideos) {
    errors.push({
      field: "scenes",
      message: `장면 ${scenes.length}개면 영상 ${wantVideos}개 + 이미지 ${scenes.length - wantVideos}개여야 합니다(현재 영상 ${videos}, 이미지 ${images}).`,
    });
  }
  if (!preservedScenes && !rules.imageOnly && scenes[0] && scenes[0].kind !== "video") {
    errors.push({ field: "scenes", message: "1번 장면(훅)은 영상이어야 합니다." });
  }
  scenes.forEach((scene) => {
    if (scene.seconds !== RULES.sceneSeconds) {
      errors.push({ field: `scenes.${scene.no}`, message: `${scene.no}번 장면은 ${RULES.sceneSeconds}초여야 합니다.` });
    }
    if (!scene.narration) errors.push({ field: `scenes.${scene.no}`, message: `${scene.no}번 장면에 내레이션이 없습니다.` });
    if (!scene.prompt) errors.push({ field: `scenes.${scene.no}`, message: `${scene.no}번 장면에 생성 프롬프트가 없습니다.` });
  });
  if (!draft.title) errors.push({ field: "title", message: "제목이 없습니다." });

  const length = countChars(draft.narration);
  const hardMax = narrationFor(hardMaxSeconds(rules), rules.speed);
  if (length > hardMax) {
    errors.push({
      field: "narration",
      message: `내레이션이 공백 제외 ${length}자라 영상이 ${hardMaxSeconds(rules)}초를 넘습니다(${hardMax}자 이하, 이 편 기준 ${rules.narrationMax}자 이하).`,
    });
  } else if (length < rules.narrationMin || length > rules.narrationMax) {
    warnings.push({ field: "narration", message: `내레이션 ${length}자 (${narrationRangeLabel(rules)}, 공백 제외)` });
  }
  if (scenes[0] && !/[?？]\s*$/.test(scenes[0].narration)) {
    warnings.push({ field: "scenes.1", message: "첫 장면이 질문형 훅이 아닙니다." });
  }
  if ([...draft.title].length > RULES.titleMax) {
    warnings.push({ field: "title", message: `제목 ${[...draft.title].length}자 (기준 ${RULES.titleMax}자 이내)` });
  }
  if (draft.tags.length < RULES.tagsMin) {
    warnings.push({ field: "tags", message: `해시태그 ${draft.tags.length}개 (기준 ${RULES.tagsMin}~${RULES.tagsMax}개)` });
  }
  if (!draft.research.some((item) => item.sources.length > 0)) {
    warnings.push({ field: "research", message: "출처 링크가 하나도 없습니다(설명란 출처 필수)." });
  }
  return { errors, warnings };
}

/** 내레이션 글자 수 기준 설명: "30초 기준 135~159자" 또는 "자동: 50초 이하 267자 이하". */
export function narrationRangeLabel(rules: LengthRules): string {
  return rules.seconds === null
    ? `자동: ${hardMaxSeconds(rules)}초 이하 ${rules.narrationMax}자 이하`
    : `${rules.seconds}초 기준 ${rules.narrationMin}~${rules.narrationMax}자`;
}
