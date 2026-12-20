#!/usr/bin/env node
// Claude 리뷰 결과(structured output JSON)를 쓸 수 있는지 판정한다. claude-review.yml 이 시도마다 부른다.
//
//   RESULT='{"summary":…,"findings":…,"verdict":…}' node scripts/review-result.mjs   → ok=true|false, reason=…
//
// 형식만 맞고 내용이 없는 결과를 거른다: 2026-12 #113·#114·#117 리뷰가 {"summary":"test","findings":"test"} 로
// 제출돼 그대로 "merge 해도 됨" 이 붙었다. 이런 결과는 결과가 없는 것과 같이 보고 다시 시도한다.
// workflow_run 은 main 의 파일로 돌아 PR 이 이 판정을 바꿀 수 없다.
import { appendFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

export const VERDICTS = ['approve', 'changes_requested'];
/** 요약은 "무엇을 바꾸는지" 한 문장은 되어야 한다. */
export const SUMMARY_MIN = 15;
/** 지적이 없을 때도 "문제 없음"(5자)은 쓴다. */
export const FINDINGS_MIN = 4;
// 시험·자리표시 값(공백·문장부호를 빼고 소문자로 비교).
const PLACEHOLDERS = new Set(['test', 'testing', 'todo', 'tbd', 'placeholder', 'summary', 'findings', 'none', 'na', 'null', 'loremipsum', '요약', '내용', '테스트']);

const normalize = (text) => text.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');

/** 쓸 수 있으면 { ok: true }, 아니면 { ok: false, reason }. */
export function checkReview(raw) {
  let result;
  try {
    result = raw ? JSON.parse(raw) : null;
  } catch {
    return { ok: false, reason: 'JSON 이 아님' };
  }
  if (!result || typeof result !== 'object') return { ok: false, reason: '결과 없음' };
  const { summary, findings, verdict } = result;
  if (!VERDICTS.includes(verdict)) return { ok: false, reason: '판정 없음' };
  if (typeof summary !== 'string' || typeof findings !== 'string') return { ok: false, reason: '요약·지적 없음' };
  for (const [label, text, min] of [['요약', summary, SUMMARY_MIN], ['지적', findings, FINDINGS_MIN]]) {
    if (PLACEHOLDERS.has(normalize(text))) return { ok: false, reason: `${label}이 자리표시 값("${text.trim()}")` };
    if (text.trim().length < min) return { ok: false, reason: `${label}이 너무 짧음(${text.trim().length}자)` };
  }
  return { ok: true };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const check = checkReview(process.env.RESULT ?? '');
  const reason = check.ok ? '' : check.reason.replace(/\s+/g, ' ');
  console.log(check.ok ? '리뷰 결과 확인: 사용 가능' : `리뷰 결과를 쓸 수 없음: ${reason}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `ok=${check.ok}\nreason=${reason}\n`);
}
