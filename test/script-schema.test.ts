import { describe, expect, it } from "vitest";
import { checkGuardrails, findForbidden } from "@/pipeline/script/guardrails";
import {
  countChars,
  fitTargetSeconds,
  guideSeconds,
  isLengthRange,
  lengthRules,
  NARRATION_HARD_MAX,
  parseTargetSeconds,
  TARGET_SECONDS,
  targetOptions,
  toDraft,
  validateScript,
  videoScenesFor,
} from "@/pipeline/script/schema";
import { lengthLine } from "@/pipeline/script/prompt";
import { validSubmission } from "./helpers/script";

/** 라쿤씨 채널의 설명란 끝 문구(migrations/…_add-channel-script-guide.sql). */
const DISCLAIMER = "※ 이 영상은 정보 제공용이며 의학적 조언이 아닙니다. 피부·건강 문제는 전문의와 상담하세요.";

/** 예시 대본(장면 4개, 152자)은 30초 분량이다(Chirp 3 HD 실측 약 5.4자/초). */
const rules30 = lengthRules(30);

describe("영상 길이별 분량", () => {
  it("길이에서 장면 수(영상·이미지)와 내레이션 글자 수가 나온다", () => {
    const table = TARGET_SECONDS.map((seconds) => {
      const rules = lengthRules(seconds);
      const videos = videoScenesFor(rules.minScenes);
      expect(rules.maxScenes).toBe(rules.minScenes);
      return `${seconds}:${videos}+${rules.minScenes - videos}:${rules.narrationMin}-${rules.narrationMax}`;
    });
    expect(table).toEqual([
      "20:2+2:89-105",
      "25:2+2:112-132",
      "30:2+2:135-159",
      "35:2+2:158-186",
      "40:3+2:181-213",
      "45:3+2:204-240",
      "50:3+3:227-267",
      "55:3+3:250-294",
    ]);
    // 가장 긴 분량(50초)이 상한 글자 수다
    expect(lengthRules(50).narrationMax).toBe(NARRATION_HARD_MAX);
    // 채널 배속이면 같은 길이에 그만큼 더 읽는다(30초 1.2배속: 159자 → 191자)
    expect(lengthRules(30, { speed: 1.2 })).toMatchObject({ narrationMin: 162, narrationMax: 191, speed: 1.2 });
    expect(lengthRules(30, { speed: 1 })).not.toHaveProperty("speed");
    expect(lengthRules(null, { speed: 1.5 }).narrationMax).toBe(Math.floor(49.6 * 5.4 * 1.5));
  });
});

describe("영상 길이 자동", () => {
  it("자동이면 장면 4~6개, 내레이션은 50초 상한만 지킨다(가이드는 프롬프트에만)", () => {
    const auto = lengthRules(null);
    expect(auto).toEqual({ seconds: null, minScenes: 4, maxScenes: 6, narrationMin: 60, narrationMax: NARRATION_HARD_MAX });
    // 편집형: 고른 클립 수가 장면 수
    expect(lengthRules(null, { scenes: 5 })).toMatchObject({ minScenes: 5, maxScenes: 5, narrationMax: NARRATION_HARD_MAX });
    expect([4, 5, 6, 7].map(videoScenesFor)).toEqual([2, 3, 3, 3]);
    expect(parseTargetSeconds("")).toBeNull();
    // 예전 범위로 저장된 기획안 길이(55초)는 가장 가까운 고를 수 있는 길이로
    expect([55, 60, 50, 30, 10, 33].map((seconds) => fitTargetSeconds(seconds))).toEqual([50, 50, 50, 30, 20, 35]);
    expect(fitTargetSeconds(null)).toBeNull();
    // 채널 범위가 있으면 그 범위로
    expect([55, 20].map((seconds) => fitTargetSeconds(seconds, { min: 25, target: 35, max: 55 }))).toEqual([55, 25]);
    expect(parseTargetSeconds("35")).toBe(35);
  });

  it("자동 대본은 장면 수가 범위 안이고 영상·이미지 비율이 맞으면 통과, 50초를 넘으면 막는다", () => {
    const draft = toDraft(validSubmission());
    // 예시 대본(장면 4개, 152자)은 자동 규칙도 지킨다(글자 수 경고 없음)
    expect(validateScript(draft, lengthRules(null))).toEqual({ errors: [], warnings: [] });
    const long = { ...draft, narration: "가".repeat(NARRATION_HARD_MAX + 1) };
    expect(validateScript(long, lengthRules(null)).errors.map((e) => e.field)).toContain("narration");
    const tooFew = { ...draft, scenes: draft.scenes.slice(0, 3) };
    expect(validateScript(tooFew, lengthRules(null)).errors[0].message).toContain("장면이 4~6개여야");
  });

  it("편집형: 길이 자동이면 클립을 4~6개 중 고른 만큼, 고정 길이면 정확히 그 수", async () => {
    const { pickCountOk, pickRangeLabel } = await import("@/pipeline/clips/picks");
    expect([3, 4, 6, 7].map((n) => pickCountOk({ targetSeconds: null }, n))).toEqual([false, true, true, false]);
    expect(pickRangeLabel({ targetSeconds: null })).toBe("4~6개");
    expect([4, 5].map((n) => pickCountOk({ targetSeconds: 35 }, n))).toEqual([true, false]);
  });

  it("채널 길이 범위: 고를 수 있는 길이·자동 가이드·장면 수·상한이 범위에서 나온다", () => {
    const range = { min: 25, target: 40, max: 55 };
    expect(isLengthRange(range)).toBe(true);
    expect([{ min: 30, target: 25, max: 50 }, { min: 20, target: 30, max: 60 }, { min: 20, target: 33, max: 50 }].map(isLengthRange)).toEqual([false, false, false]);
    expect(targetOptions(range)).toEqual([25, 30, 35, 40, 45, 50, 55]);
    expect(targetOptions()).toEqual([20, 25, 30, 35, 40, 45, 50]);
    expect(guideSeconds(range)).toEqual([35, 45]);
    expect(guideSeconds({ min: 20, target: 20, max: 30 })).toEqual([20, 25]);
    const auto = lengthRules(null, { range });
    expect(auto).toMatchObject({ minScenes: 4, maxScenes: 6, narrationMax: Math.floor(54.6 * 5.4), range });
    expect(lengthRules(null, { range: { min: 20, target: 30, max: 50 } })).not.toHaveProperty("range");
    const line = lengthLine(auto);
    expect(line).toContain("보통 40초 안팎(35~45초");
    expect(line).toContain(`55초를 넘으면 안 된다(내레이션 최대 ${Math.floor(54.6 * 5.4)}자)`);
    // 상한도 채널 최대 길이: 기본(50초) 상한을 넘는 글자 수도 55초 채널이면 통과
    const over = validSubmission();
    over.scenes[3].narration = "가".repeat(NARRATION_HARD_MAX - 100);
    expect(validateScript(toDraft(over), lengthRules(null, { scenes: 4, range })).errors.map((e) => e.field)).not.toContain("narration");
    expect(validateScript(toDraft(over), lengthRules(null, { scenes: 4 })).errors.map((e) => e.field)).toContain("narration");
  });

  it("프롬프트 분량 줄: 자동은 '핵심만, 보통 30초 안팎' 가이드와 50초 상한만, 고정은 정확한 수", () => {
    const auto = lengthLine(lengthRules(null));
    expect(auto).toContain("길이 자동");
    expect(auto).toContain("핵심만, 보통 30초 안팎(25~35초");
    expect(auto).toContain(`50초를 넘으면 안 된다(내레이션 최대 ${NARRATION_HARD_MAX}자)`);
    expect(auto).toContain("장면 4~6개 중 내용에 맞게");
    expect(lengthLine(lengthRules(null, { scenes: 5 }))).toContain("장면 5개(고른 클립 수, AI 영상 3개 + AI 이미지 2개)");
    expect(lengthLine(lengthRules(35))).toBe(
      "35초 영상 — 장면 4개(AI 영상 2개 + AI 이미지 2개), 내레이션 전체 공백 제외 158~186자",
    );
  });
});

describe("대본 형식", () => {
  it("예시 대본은 규칙을 지킨다", () => {
    const draft = toDraft(validSubmission());
    expect(countChars(draft.narration)).toBe(152);
    expect(validateScript(draft, rules30)).toEqual({ errors: [], warnings: [] });
  });

  it("길이마다 장면 수가 다르고, 50초를 넘길 내레이션은 오류로 막는다", () => {
    const draft = toDraft(validSubmission());
    // 영상·이미지 비율은 실제 장면 수로 따진다(4개면 2+2 라 장면 수 오류만)
    expect(validateScript(draft, lengthRules(50)).errors.map((e) => e.message)).toEqual([
      "50초 영상은 장면이 정확히 6개여야 합니다(현재 4개).",
    ]);
    // 25초면 152자는 길다(경고)
    expect(validateScript(draft, lengthRules(25)).warnings[0].message).toBe("내레이션 152자 (25초 기준 112~132자, 공백 제외)");

    const long = validSubmission();
    long.scenes[3].narration = "가".repeat(NARRATION_HARD_MAX);
    const { errors, warnings } = validateScript(toDraft(long), rules30);
    expect(errors.map((e) => e.message).join()).toContain("영상이 50초를 넘습니다");
    // 배속이면 그만큼 더 읽어도 50초 안이다(1배속 상한 267자를 조금 넘는 272자: 1배속은 오류, 1.3배속은 통과)
    const over = validSubmission();
    over.scenes[3].narration = "가".repeat(NARRATION_HARD_MAX - 100);
    const fields = (speed: number) => validateScript(toDraft(over), lengthRules(null, { scenes: 4, speed })).errors.map((e) => e.field);
    expect(fields(1)).toContain("narration");
    expect(fields(1.3)).not.toContain("narration");
    expect(warnings.map((w) => w.field)).not.toContain("narration");
  });

  it("저장 형태: 내레이션은 장면을 이어 붙이고, #shorts 를 맨 앞에, 설명란에 출처와 채널 끝 문구", () => {
    const draft = toDraft(validSubmission({ tags: ["PDRN", "#PDRN", " 피부 과학 ", "a", "b", "c"] }), DISCLAIMER);
    expect(draft.narration.startsWith("연어에서 뽑은 DNA")).toBe(true);
    expect(draft.tags).toEqual(["#shorts", "#PDRN", "#피부과학", "#a", "#b"]);
    expect(draft.description).toContain("출처\n- Squadrito 2014: https://pubmed.ncbi.nlm.nih.gov/24685532/");
    expect(draft.description.endsWith(DISCLAIMER)).toBe(true);
    expect(draft.needsAiDisclosure).toBe(false);
    // 끝 문구가 없는 채널(새새 열매)은 출처에서 끝난다
    expect(toDraft(validSubmission()).description.endsWith("https://pubmed.ncbi.nlm.nih.gov/24685532/")).toBe(true);
  });

  it("출처는 http(s) 링크만 남긴다", () => {
    const draft = toDraft(
      validSubmission({
        research: [
          {
            claim: "x",
            evidence: "limited",
            sources: [
              { title: "악성", url: "javascript:alert(1)" },
              { title: "데이터", url: "data:text/html,hi" },
              { title: "논문", url: " https://example.org/paper " },
            ],
          },
        ],
      }),
    );
    expect(draft.research[0].sources).toEqual([{ title: "논문", url: "https://example.org/paper" }]);
    expect(draft.description).not.toContain("javascript:");
  });

  it("실사풍 인물이 있으면 AI 합성 공개 표시", () => {
    const submission = validSubmission();
    submission.scenes[1].realistic_person = true;
    expect(toDraft(submission).needsAiDisclosure).toBe(true);
  });

  it("장면 구성이 틀리면 오류", () => {
    const submission = validSubmission();
    submission.scenes[0].kind = "image";
    submission.scenes[2].seconds = 6;
    const { errors } = validateScript(toDraft(submission), rules30);
    expect(errors.map((e) => e.message)).toEqual([
      "장면 4개면 영상 2개 + 이미지 2개여야 합니다(현재 영상 1, 이미지 3).",
      "1번 장면(훅)은 영상이어야 합니다.",
      "3번 장면은 5초여야 합니다.",
    ]);
    expect(
      validateScript(toDraft(validSubmission({ scenes: validSubmission().scenes.slice(0, 3) })), rules30).errors[0].message,
    ).toContain("정확히 4개");
  });

  it("길이·훅·제목·출처 문제는 경고", () => {
    const submission = validSubmission({ title: "가".repeat(41), research: [{ claim: "x", evidence: "none", sources: [] }] });
    submission.scenes[0].narration = "짧은 훅.";
    submission.scenes[1].narration = "짧다.";
    const fields = validateScript(toDraft(submission), rules30).warnings.map((w) => w.field);
    expect(fields).toEqual(["narration", "scenes.1", "title", "research"]);
  });
});

describe("금지 표현 검사", () => {
  it("의약품 오인·과장·권위 차용 표현을 찾는다", () => {
    expect(findForbidden("피부 재생 효과로 여드름을 없애 줍니다").map((f) => f.match)).toEqual(["피부 재생", "여드름을 없애"]);
    expect(findForbidden("100% 효과, 부작용이 전혀 없어요").map((f) => f.reason)).toEqual([
      "효능 단정·과장",
      "안전성 단정(부작용 없음)",
    ]);
    expect(findForbidden("피부과 전문가가 추천한 성분")).toHaveLength(1);
  });

  it("고지 문구와 평범한 설명은 걸리지 않는다", () => {
    expect(findForbidden(DISCLAIMER)).toEqual([]);
    expect(findForbidden("바르는 형태는 임상 근거가 부족합니다")).toEqual([]);
  });

  it("내레이션·제목·설명란·태그 위치를 알려 준다", () => {
    const submission = validSubmission({ title: "주름 제거 끝판왕" });
    submission.scenes[2].narration = "상처 치료 연구에서 시작됐습니다.";
    const fields = checkGuardrails(toDraft(submission)).map((p) => p.field);
    expect(fields).toEqual(["scenes.3", "title"]);
  });
});
