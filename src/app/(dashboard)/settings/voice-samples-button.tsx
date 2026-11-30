"use client";

import { useActionState } from "react";
import { requestVoiceSamplesAction, type SimpleState } from "../actions";

/** 목소리 샘플 만들기(Actions). 누르는 것이 실행 확인이다(Google 무료 한도 안). */
export function VoiceSamplesButton({ disabled, label }: { disabled: boolean; label: string }) {
  const [state, formAction, pending] = useActionState<SimpleState, FormData>(requestVoiceSamplesAction, {});
  return (
    <form action={formAction} className="stack">
      <button type="submit" className="secondary" disabled={disabled || pending || state.saved}>
        {pending ? "요청 중…" : label}
      </button>
      {state.saved ? <p className="small">요청했습니다. 1~2분 뒤 이 화면을 새로 고치면 샘플이 보입니다.</p> : null}
      {state.error ? <p className="error">{state.error}</p> : null}
    </form>
  );
}
