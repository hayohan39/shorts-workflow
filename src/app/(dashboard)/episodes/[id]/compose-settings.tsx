"use client";

import { useActionState, type CSSProperties, type ReactNode } from "react";
import { captionLines, HIGHLIGHT_PATTERN, lineMaxFor, SUBTITLE_FONT } from "@/pipeline/compose/ass";
import { NARRATION_SPEED } from "@/pipeline/script/schema";
import { saveComposeSettingsAction, type SimpleState } from "../../actions";

export interface ComposeValues {
  narrationSpeed: number;
  subtitleFont: number;
}

/** 작업실 "편집": 미리보기를 보며 배속·자막 크기를 고르고, 저장하거나 저장하고 바로 다시 합성한다. */
export interface ComposeEdit {
  episodeId: number;
  /** 저장된 값(이 편에서 고른 값, 없으면 채널 기본값). */
  saved: ComposeValues;
  /** 지금 완성 영상을 합성할 때 쓴 값(예전 영상은 기록이 없어 null). */
  composed: Partial<ComposeValues> | null;
  /** 음악형: 배속이 없고, 가사 자막은 4px 크게 넣는다. */
  music: boolean;
  /** 저장할 수 없는 이유(진행 중·영상 승인 뒤). null 이면 저장할 수 있다. */
  lockedReason: string | null;
  /** 저장하고 바로 다시 합성할 수 있는지(장면·내레이션이 다 있고 합성할 수 있는 단계). */
  canRecompose: boolean;
  /** 음악형 미리보기에 띄울 가사 한 줄. */
  sample?: string;
}

/** 자막 줄: 합성과 같이 숫자·연도는 노란색. */
export function CaptionLines({ lines }: { lines: string[] }) {
  return lines.map((line, i) => (
    <span key={i} className="caption-line">
      {line.split(new RegExp(`(${HIGHLIGHT_PATTERN.source})`)).map((part, j) =>
        j % 2 ? <b key={j}>{part}</b> : part,
      )}
    </span>
  ));
}

export function ComposeSettings({
  edit,
  values,
  onChange,
}: {
  edit: ComposeEdit;
  values: ComposeValues;
  onChange: (values: ComposeValues) => void;
}) {
  const [state, formAction, pending] = useActionState<SimpleState, FormData>(saveComposeSettingsAction, {});
  const { narrationSpeed: speed, subtitleFont: font } = values;
  const dirty = speed !== edit.saved.narrationSpeed || font !== edit.saved.subtitleFont;
  const composed = edit.composed;
  // 완성 영상이 지금 고른 값과 다르게 합성됐으면 알린다(기록이 없는 예전 영상은 알 수 없어 넘어간다).
  const stale =
    composed &&
    ((!edit.music && composed.narrationSpeed !== undefined && composed.narrationSpeed !== speed) ||
      (composed.subtitleFont !== undefined && composed.subtitleFont !== font));
  const shownFont = edit.music ? font + 4 : font;

  let note: ReactNode = null;
  if (edit.lockedReason) note = <p className="muted small">{edit.lockedReason}</p>;
  else if (stale) {
    note = (
      <p className="warn small">
        완성 영상은 이전 설정
        {composed?.narrationSpeed !== undefined && !edit.music ? ` ${composed.narrationSpeed.toFixed(1)}배 ·` : ""}
        {composed?.subtitleFont !== undefined ? ` ${edit.music ? composed.subtitleFont + 4 : composed.subtitleFont}px` : ""}
        로 합성됐습니다. 다시 합성하면 반영됩니다.
      </p>
    );
  }

  return (
    <form action={formAction} className="compose-settings stack">
      <div className="compose-settings-head">
        <h3>편집</h3>
        {dirty ? (
          <button type="button" className="link small" onClick={() => onChange(edit.saved)}>
            되돌리기
          </button>
        ) : null}
      </div>
      <input type="hidden" name="id" value={edit.episodeId} />
      {edit.music ? (
        <input type="hidden" name="narrationSpeed" value={edit.saved.narrationSpeed} />
      ) : (
        <label className="field">
          <span>
            내레이션 배속 <output className="range-value">{speed.toFixed(1)}배</output>
          </span>
          <input
            type="range"
            name="narrationSpeed"
            min={NARRATION_SPEED.min}
            max={NARRATION_SPEED.max}
            step={NARRATION_SPEED.step}
            value={speed}
            onChange={(event) => onChange({ ...values, narrationSpeed: Number(event.target.value) })}
          />
        </label>
      )}
      <label className="field">
        <span>
          {edit.music ? "가사 자막 크기" : "자막 크기"}{" "}
          <output className="range-value">
            {shownFont}px · 한 줄 {lineMaxFor(font)}자
          </output>
        </span>
        <input
          type="range"
          name="subtitleFont"
          min={SUBTITLE_FONT.min}
          max={SUBTITLE_FONT.max}
          step={SUBTITLE_FONT.step}
          value={font}
          onChange={(event) => onChange({ ...values, subtitleFont: Number(event.target.value) })}
        />
      </label>
      {edit.music && edit.sample ? (
        <div className="subtitle-preview compose-sample" aria-hidden style={{ "--font": shownFont } as CSSProperties}>
          <span>
            <CaptionLines lines={captionLines(edit.sample, lineMaxFor(font))} />
          </span>
        </div>
      ) : !edit.music ? (
        <p className="muted small">위 장면 미리보기에 바로 반영됩니다. ▶ 내레이션과 보기로 빠르기·자막 넘김을 확인하세요.</p>
      ) : null}
      {note}
      {edit.lockedReason ? null : (
        <div className="row">
          {edit.canRecompose ? (
            <button type="submit" name="recompose" value="1" disabled={pending || (!dirty && !stale)}>
              {pending ? "요청 중…" : dirty ? "저장하고 다시 합성 (무료)" : "이 설정으로 다시 합성 (무료)"}
            </button>
          ) : null}
          <button type="submit" className={edit.canRecompose ? "secondary" : undefined} disabled={pending || !dirty}>
            {edit.canRecompose ? "저장만" : "저장"}
          </button>
        </div>
      )}
      {state.error ? <p className="error small">{state.error}</p> : null}
      {state.saved && !pending && !dirty ? <p className="ok small">저장했습니다. 다음 합성부터 반영됩니다.</p> : null}
    </form>
  );
}
