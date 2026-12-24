"use client";

import { useActionState } from "react";
import {
  adoptClipsAction,
  fillSceneAction,
  removeSceneClipAction,
  resetScenesAction,
  retryCollectAction,
  searchSceneAction,
  setDailyAction,
  swapClipAction,
  swapSceneAction,
  type ClipActionState,
} from "./actions";

type Action = (prev: ClipActionState, formData: FormData) => Promise<ClipActionState>;

function ActionButton({
  action,
  fields,
  label,
  className,
  disabled = false,
}: {
  action: Action;
  fields: Record<string, number | string>;
  label: string;
  className?: string;
  disabled?: boolean;
}) {
  const [state, formAction, pending] = useActionState<ClipActionState, FormData>(action, {});
  return (
    <form action={formAction} className="stack">
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <button type="submit" className={className} disabled={disabled || pending}>
        {pending ? "요청 중…" : label}
      </button>
      {state.error ? <p className="error">{state.error}</p> : null}
    </form>
  );
}

export function RetryCollectButton({ id }: { id: number }) {
  return <ActionButton action={retryCollectAction} fields={{ id }} label="다시 수집" />;
}

export function AdoptButton({ id, label, disabled }: { id: number; label: string; disabled: boolean }) {
  return <ActionButton action={adoptClipsAction} fields={{ id }} label={label} disabled={disabled} />;
}

export function SwapButton({ id, selected, alternate }: { id: number; selected: number; alternate: number }) {
  return (
    <ActionButton action={swapClipAction} fields={{ id, selected, alternate }} label="이걸로 교체" className="secondary" />
  );
}

export function DailyToggle({ enabled }: { enabled: boolean }) {
  return (
    <ActionButton
      action={setDailyAction}
      fields={{ enabled: enabled ? "0" : "1" }}
      label={enabled ? "매일 채우기 끄기" : "매일 채우기 켜기"}
      className={enabled ? "secondary" : undefined}
    />
  );
}

export function FillSceneButton({ id, scene, clip }: { id: number; scene: number; clip: number }) {
  return <ActionButton action={fillSceneAction} fields={{ id, scene, clip }} label="이 장면에 넣기" className="secondary" />;
}

export function SwapSceneButton({ id, scene, clip, disabled }: { id: number; scene: number; clip: number; disabled: boolean }) {
  return (
    <ActionButton action={swapSceneAction} fields={{ id, scene, clip }} label="바꾸기" className="secondary" disabled={disabled} />
  );
}

export function ResetScenesButton({ id, disabled }: { id: number; disabled: boolean }) {
  return <ActionButton action={resetScenesAction} fields={{ id }} label="모든 장면 새로 찾기" disabled={disabled} />;
}

export function SceneSearchForm({ id, scene, keyword, disabled }: { id: number; scene: number; keyword: string; disabled: boolean }) {
  const [state, formAction, pending] = useActionState<ClipActionState, FormData>(searchSceneAction, {});
  return (
    <form action={formAction} className="stack">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="scene" value={scene} />
      <div className="row">
        <input name="keyword" required maxLength={100} defaultValue={state.topic ?? keyword} aria-label={`장면 ${scene} 소재 검색어`} />
        <button type="submit" disabled={disabled || pending}>
          {pending ? "요청 중…" : "찾기"}
        </button>
      </div>
      {state.error ? <p className="error small">{state.error}</p> : null}
    </form>
  );
}

export function RemoveSceneClipButton({ id, asset }: { id: number; asset: number }) {
  return <ActionButton action={removeSceneClipAction} fields={{ id, asset }} label="클립 빼기" className="secondary" />;
}
