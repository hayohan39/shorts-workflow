import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkReview } from "../scripts/review-result.mjs";

const review = (fields: Record<string, unknown>) =>
  JSON.stringify({ summary: "채널마다 영상 길이 범위를 고르게 바꾼다.", findings: "문제 없음", verdict: "approve", ...fields });

describe("Claude 리뷰 결과 확인", () => {
  it("요약·지적·판정이 있는 결과는 쓴다(지적이 없으면 \"문제 없음\")", () => {
    expect(checkReview(review({}))).toEqual({ ok: true });
    expect(checkReview(review({ verdict: "changes_requested", findings: "- `a.ts:3` 빈 배열이면 깨진다" }))).toEqual({ ok: true });
  });

  it("형식만 맞고 내용이 시험 값인 결과는 쓰지 않는다(#113·#114·#117)", () => {
    expect(checkReview(JSON.stringify({ summary: "test", findings: "test", verdict: "approve" }))).toMatchObject({
      ok: false,
      reason: '요약이 자리표시 값("test")',
    });
    expect(checkReview(review({ findings: " TODO. " }))).toMatchObject({ ok: false, reason: '지적이 자리표시 값("TODO.")' });
    expect(checkReview(review({ summary: "짧은 요약" }))).toMatchObject({ ok: false, reason: "요약이 너무 짧음(5자)" });
  });

  it("비었거나 JSON 이 아니거나 판정이 없으면 쓰지 않는다", () => {
    expect(checkReview("")).toMatchObject({ ok: false, reason: "결과 없음" });
    expect(checkReview("null")).toMatchObject({ ok: false, reason: "결과 없음" });
    expect(checkReview("{")).toMatchObject({ ok: false, reason: "JSON 이 아님" });
    expect(checkReview(review({ verdict: "maybe" }))).toMatchObject({ ok: false, reason: "판정 없음" });
    expect(checkReview(review({ findings: 3 }))).toMatchObject({ ok: false, reason: "요약·지적 없음" });
  });

  it("워크플로는 확인을 통과한 결과만 쓰고, 못 쓰면 다시 시도한다", () => {
    const yml = readFileSync(path.join(__dirname, "..", ".github", "workflows", "claude-review.yml"), "utf8");
    expect(yml).toMatch(/id: retry\n\s+if: steps\.pr\.outputs\.number != '' && steps\.check\.outputs\.ok != 'true'/);
    expect(yml).toContain("steps.check.outputs.ok == 'true' && steps.claude.outputs.structured_output");
    expect(yml).toContain("steps.check_retry.outputs.ok == 'true' && steps.retry.outputs.structured_output");
  });
});
