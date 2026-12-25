"use client";

import { useActionState } from "react";
import { collectStatsAction, type SimpleState } from "../actions";

export function CollectButton({ disabled }: { disabled: boolean }) {
  const [state, formAction, pending] = useActionState<SimpleState, FormData>(collectStatsAction, {});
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
