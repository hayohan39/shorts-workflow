"use client";

import { useActionState } from "react";
import { reopenScriptAction, reopenVideoAction, type SimpleState } from "../../actions";

/** 유튜브에 올린 쇼츠를 되돌릴 때의 안내. */
function UploadedNote() {
  return (
    <p className="callout warn-box small">
      유튜브에 올린 영상은 그대로 남습니다. 고쳐서 다시 올리면 <strong>새 영상</strong>으로 올라가니, 예전 영상은 YouTube Studio 에서
      비공개로 돌리거나 지우세요. 예전 영상 링크는 업로드 칸에 남습니다.
    </p>
  );
}

/** 승인한 대본을 다시 고치기(대본 검토로 되돌림). */
export function ReopenScriptButton({ episodeId, uploaded = false }: { episodeId: number; uploaded?: boolean }) {
  const [state, formAction, pending] = useActionState<SimpleState, FormData>(reopenScriptAction, {});
  return (
    <form action={formAction} className="stack">
      <input type="hidden" name="id" value={episodeId} />
      <p className="muted small">
        대본 검토로 되돌려 직접 고치거나 반려(다시 생성)할 수 있습니다. 만든 내레이션·장면은 지우지 않습니다. 대본을 고치면
        내레이션은 다시 만들어야 하고, AI 장면은 새 대본으로 다시 만듭니다(유료). 고치지 않고 다시 승인하면 그대로 이어집니다.
      </p>
      {uploaded ? <UploadedNote /> : null}
      <button type="submit" className="secondary" disabled={pending}>
        {pending ? "되돌리는 중…" : "대본 다시 고치기"}
      </button>
      {state.error ? <p className="error small">{state.error}</p> : null}
    </form>
  );
}

/** 승인한(올린) 영상을 영상 검토로 되돌리기. */
export function ReopenVideoButton({
  episodeId,
  uploaded,
  hint,
}: {
  episodeId: number;
  uploaded: boolean;
  /** 되돌린 뒤 할 수 있는 일(생성형·음악형이 다르다). */
  hint: string;
}) {
  const [state, formAction, pending] = useActionState<SimpleState, FormData>(reopenVideoAction, {});
  return (
    <details className="ws-fold">
      <summary>영상 다시 고치기</summary>
      <form action={formAction} className="stack">
        <input type="hidden" name="id" value={episodeId} />
        <p className="muted small">영상 검토로 되돌립니다. {hint} 만든 것은 지우지 않고, 다시 승인하면 업로드 대기가 됩니다.</p>
        {uploaded ? <UploadedNote /> : null}
        <button type="submit" className="secondary" disabled={pending}>
          {pending ? "되돌리는 중…" : "영상 검토로 되돌리기"}
        </button>
        {state.error ? <p className="error small">{state.error}</p> : null}
      </form>
    </details>
  );
}
