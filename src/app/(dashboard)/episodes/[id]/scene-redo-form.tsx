"use client";

import { useActionState } from "react";
import { redoSceneAction, type SimpleState } from "../../actions";

/** 장면 하나를 프롬프트를 고쳐 다시 만든다. 버튼의 비용이 이 장면 하나의 예상 비용이다(누르는 것이 확인). */
export function SceneRedoForm({
  episodeId,
  sceneNo,
  prompt,
  cost,
  maxLength,
  afterCompose,
}: {
  episodeId: number;
  sceneNo: number;
  prompt: string;
  /** "약 525크레딧" / "약 $0.10" */
  cost: string;
  maxLength: number;
  afterCompose: boolean;
}) {
  const [state, formAction, pending] = useActionState<SimpleState, FormData>(redoSceneAction, {});
  return (
    <details>
      <summary className="small">이 장면 다시 만들기</summary>
      <form action={formAction} className="stack">
        <input type="hidden" name="id" value={episodeId} />
        <input type="hidden" name="sceneNo" value={sceneNo} />
        <label className="field">
          <span className="small">프롬프트(영상·이미지 생성 모델용 묘사, 영어 가능)</span>
          <textarea name="prompt" rows={4} maxLength={maxLength} defaultValue={prompt} required />
          <small className="muted">
            내레이션·자막은 그대로이고 이 장면의 그림만 새로 만듭니다.
            {afterCompose ? " 만든 뒤 영상 합성을 다시 돌리세요(크레딧 없음)." : ""}
          </small>
        </label>
        <button type="submit" disabled={pending}>
          {pending ? "요청 중…" : `다시 만들기 (${cost})`}
        </button>
        {state.error ? <p className="error">{state.error}</p> : null}
      </form>
    </details>
  );
}
