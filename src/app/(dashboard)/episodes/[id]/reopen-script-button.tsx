"use client";

import { useActionState } from "react";
import { reopenScriptAction, type SimpleState } from "../../actions";

/** 승인한 대본을 다시 고치기(대본 검토로 되돌림). */
export function ReopenScriptButton({ episodeId }: { episodeId: number }) {
  const [state, formAction, pending] = useActionState<SimpleState, FormData>(reopenScriptAction, {});
  return (
    <form action={formAction} className="stack">
      <input type="hidden" name="id" value={episodeId} />
      <p className="muted small">
        대본 검토로 되돌려 직접 고치거나 반려(다시 생성)할 수 있습니다. 만든 내레이션·장면은 지우지 않습니다. 대본을 고치면
        내레이션은 다시 만들어야 하고, AI 장면은 새 대본으로 다시 만듭니다(유료). 고치지 않고 다시 승인하면 그대로 이어집니다.
      </p>
      <button type="submit" className="secondary" disabled={pending}>
        {pending ? "되돌리는 중…" : "대본 다시 고치기"}
      </button>
      {state.error ? <p className="error small">{state.error}</p> : null}
    </form>
  );
}
