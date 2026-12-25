"use client";

import { useActionState } from "react";
import { collectTrendsAction, saveTrendKeywordsAction, type IdeaActionState } from "../channels/actions";

export function TrendKeywordsForm({ slug, keywords, max }: { slug: string; keywords: string[]; max: number }) {
  const [state, formAction, pending] = useActionState<IdeaActionState, FormData>(saveTrendKeywordsAction, {});
  return (
    <form action={formAction} className="stack">
      <input type="hidden" name="slug" value={slug} />
      <label className="field">
        <span>지켜볼 검색어 (최대 {max}개)</span>
        {/* 저장한 값이 바뀌면 칸을 새로 그린다(폼은 제출 뒤 처음 값으로 돌아간다). */}
        <textarea key={keywords.join()} name="keywords" rows={3} defaultValue={keywords.join(", ")} />
        <small className="muted">쉼표나 줄바꿈으로 나눕니다. 비우면 이 채널은 모으지 않습니다. 바꾼 검색어는 다음 수집부터 씁니다.</small>
      </label>
      {state.error ? <p className="error">{state.error}</p> : null}
      {state.saved && !pending ? <p className="ok small">저장했습니다.</p> : null}
      <button type="submit" className="secondary" disabled={pending}>
        {pending ? "저장 중…" : "검색어 저장"}
      </button>
    </form>
  );
}

export function CollectTrendsButton({ disabled }: { disabled: boolean }) {
  const [state, formAction, pending] = useActionState<IdeaActionState, FormData>(collectTrendsAction, {});
  return (
    <form action={formAction} className="stack">
      <button type="submit" className="secondary" disabled={disabled || pending}>
        {pending ? "요청 중…" : "지금 수집하기 (무료)"}
      </button>
      {state.error ? <p className="error">{state.error}</p> : null}
      {state.saved ? <p className="small muted">요청했습니다. 1~2분 뒤 새로 고치면 보입니다.</p> : null}
    </form>
  );
}
