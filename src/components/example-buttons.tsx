"use client";

import { useActionState } from "react";
import { deleteExampleAction, saveExampleAction, type IdeaActionState } from "@/app/(dashboard)/channels/actions";

const VERDICT_LABELS = { good: "👍 좋은 예", bad: "👎 피할 예" } as const;

/**
 * 참고 사례로 저장: 좋은 예(이런 느낌으로) / 피할 예(이런 점은 피하기) + 이유 메모.
 * 저장한 사례는 다음 추천(idea)·대본(script) 요청에 같이 들어간다.
 */
export function ExampleButtons({
  kind,
  sourceId,
  saved,
  noteMax,
}: {
  kind: "idea" | "script";
  sourceId: number;
  saved: { verdict: "good" | "bad"; note: string } | null;
  noteMax: number;
}) {
  const [state, formAction, pending] = useActionState<IdeaActionState, FormData>(saveExampleAction, {});
  const what = kind === "idea" ? "추천" : "대본";
  return (
    <details className="example-save">
      <summary className="small">
        {saved ? `${VERDICT_LABELS[saved.verdict]}로 저장됨${saved.note ? ` · ${saved.note}` : ""}` : "참고 사례로 저장"}
      </summary>
      <form action={formAction} className="stack">
        <input type="hidden" name="kind" value={kind} />
        <input type="hidden" name="sourceId" value={sourceId} />
        <label className="field">
          <span className="small">왜 좋은지·왜 피할지 (선택)</span>
          <input
            name="note"
            maxLength={noteMax}
            defaultValue={saved?.note ?? ""}
            placeholder={
              kind === "idea" ? "예: 훅이 궁금하고 목차가 이야기처럼 이어짐" : "예: 장면 사이가 자연스럽고 말투가 친근함"
            }
          />
        </label>
        <div className="row">
          <button type="submit" name="verdict" value="good" className="secondary" disabled={pending}>
            {VERDICT_LABELS.good}
          </button>
          <button type="submit" name="verdict" value="bad" className="secondary" disabled={pending}>
            {VERDICT_LABELS.bad}
          </button>
        </div>
        <small className="muted">다음 {what}을 만들 때 Claude 에게 이 채널의 사례로 같이 보냅니다(판정마다 최근 3개).</small>
        {state.error ? <p className="error">{state.error}</p> : null}
      </form>
    </details>
  );
}

/** 채널 설정의 참고 사례 목록에서 지우기. */
export function DeleteExampleButton({ id }: { id: number }) {
  const [state, formAction, pending] = useActionState<IdeaActionState, FormData>(deleteExampleAction, {});
  return (
    <form action={formAction}>
      <input type="hidden" name="id" value={id} />
      <button type="submit" className="secondary" disabled={pending}>
        {pending ? "지우는 중…" : "지우기"}
      </button>
      {state.error ? <p className="error">{state.error}</p> : null}
    </form>
  );
}
