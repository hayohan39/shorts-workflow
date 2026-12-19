"use client";

import { useActionState } from "react";
import { DirectionField } from "@/components/direction-field";
import { LengthSelect } from "@/components/length-select";
import type { Idea } from "@/pipeline/ideas/store";
import { fitTargetSeconds, type LengthRange } from "@/pipeline/script/schema";
import { createFromIdeaAction, decideIdeaAction, requestIdeasAction, type IdeaActionState } from "../../actions";

/** "지금 추천 받기" (Claude 비용, 누르는 것이 확인). */
export function RequestIdeasButton({ slug, disabled, label }: { slug: string; disabled: boolean; label: string }) {
  const [state, formAction, pending] = useActionState<IdeaActionState, FormData>(requestIdeasAction, {});
  return (
    <form action={formAction} className="stack">
      <input type="hidden" name="slug" value={slug} />
      <button type="submit" disabled={disabled || pending}>
        {pending ? "요청 중…" : label}
      </button>
      {state.error ? <p className="error">{state.error}</p> : null}
    </form>
  );
}

/** 기획안 카드의 버튼: 이걸로 만들기(고쳐서 만들기) · 저장 · 폐기 · 되살리기. */
export function IdeaActions({
  idea,
  startLabel,
  showLength,
  outlineLabel = "목차",
  lengthRange,
}: {
  idea: Idea;
  startLabel: string;
  showLength: boolean;
  outlineLabel?: string;
  /** 채널 길이 범위 */
  lengthRange: LengthRange;
}) {
  const [created, createAction, creating] = useActionState<IdeaActionState, FormData>(createFromIdeaAction, {});
  const [decided, decideAction, deciding] = useActionState<IdeaActionState, FormData>(decideIdeaAction, {});
  const busy = creating || deciding;
  if (idea.status === "discarded") {
    return (
      <form action={decideAction} className="row idea-actions">
        <input type="hidden" name="id" value={idea.id} />
        <button type="submit" name="decision" value="saved" className="secondary" disabled={busy}>
          되살려 저장
        </button>
        {decided.error ? <p className="error">{decided.error}</p> : null}
      </form>
    );
  }
  return (
    <div className="stack idea-actions">
      <form action={createAction} className="stack">
        <input type="hidden" name="id" value={idea.id} />
        <details className="idea-edit">
          <summary className="small">고쳐서 만들기</summary>
          <label className="field">
            <span>제목(주제)</span>
            <input name="title" defaultValue={idea.title} maxLength={200} required />
          </label>
          <label className="field">
            <span>{outlineLabel}</span>
            <textarea name="outline" rows={5} maxLength={1900} defaultValue={idea.outline} />
          </label>
          <DirectionField />
          {idea.clipIds ? (
            <p className="muted small">길이({fitTargetSeconds(idea.targetSeconds, lengthRange)}초)와 장면 소재는 후보 그대로입니다.</p>
          ) : showLength ? (
            <LengthSelect defaultValue={idea.targetSeconds} range={lengthRange} hint="훅은 기획안 그대로 목차 맨 앞에 넣습니다." />
          ) : (
            <p className="muted small">쇼츠 길이는 올린 음원 길이를 씁니다.</p>
          )}
        </details>
        <button type="submit" disabled={busy}>
          {creating ? "만드는 중…" : startLabel}
        </button>
        {created.error ? <p className="error">{created.error}</p> : null}
      </form>
      <form action={decideAction} className="row">
        <input type="hidden" name="id" value={idea.id} />
        {idea.status === "new" ? (
          <button type="submit" name="decision" value="saved" className="secondary" disabled={busy}>
            저장
          </button>
        ) : null}
        <button type="submit" name="decision" value="discarded" className="secondary" disabled={busy}>
          폐기
        </button>
        {decided.error ? <p className="error">{decided.error}</p> : null}
      </form>
    </div>
  );
}
