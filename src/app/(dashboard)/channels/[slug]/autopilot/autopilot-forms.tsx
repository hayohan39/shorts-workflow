"use client";

import { useActionState } from "react";
import { ComposeDefaults } from "@/components/compose-defaults";
import { makeShortNowAction, saveAutopilotAction, type IdeaActionState } from "../../actions";

export interface AutopilotValues {
  enabled: boolean;
  everyDays: number;
  hour: number;
  monthlyUsd: number;
  voiceId: string;
  subtitleFont: number;
  narrationSpeed: number;
}

const hourLabel = (hour: number) => `${hour < 12 ? "오전" : "오후"} ${hour % 12 || 12}시`;

/** 자동 운전 설정. 켜는 것이 정기 실행 비용의 승인이다. */
export function AutopilotForm({
  slug,
  values,
  voices,
  costPerShort,
}: {
  slug: string;
  values: AutopilotValues;
  voices: { id: string; label: string }[];
  costPerShort: number;
}) {
  const [state, formAction, pending] = useActionState<IdeaActionState, FormData>(saveAutopilotAction, {});
  return (
    <form action={formAction} className="stack">
      <input type="hidden" name="slug" value={slug} />
      {/* 저장한 값이 바뀌면 칸을 새로 그린다(폼은 제출 뒤 처음 값으로 돌아간다). */}
      <div key={JSON.stringify(values)} className="stack">
        <label className="choice">
          <input type="checkbox" name="enabled" defaultChecked={values.enabled} />
          <span>
            <strong>자동 운전 켜기</strong>
            <br />
            <span className="muted small">
              주제 고르기부터 예약 업로드까지 혼자 합니다. AI 리뷰를 통과하지 못한 영상은 올리지 않습니다.
            </span>
          </span>
        </label>
        <label className="field">
          <span>주기</span>
          <select name="everyDays" defaultValue={values.everyDays}>
            {[1, 2, 3, 4, 5, 6, 7].map((days) => (
              <option key={days} value={days}>
                {days === 1 ? "매일" : `${days}일마다`} 한 편 (한 달 약 ${((30 / days) * costPerShort).toFixed(1)})
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>공개 시각 (한국 시간)</span>
          <select name="hour" defaultValue={values.hour}>
            {Array.from({ length: 24 }, (_, hour) => (
              <option key={hour} value={hour}>
                {hourLabel(hour)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>목소리</span>
          <select name="voiceId" defaultValue={values.voiceId}>
            {voices.map((voice) => (
              <option key={voice.id} value={voice.id}>
                {voice.label}
              </option>
            ))}
          </select>
          <small className="muted">설정 화면에서 미리 들어 볼 수 있습니다. 직접 만드는 쇼츠의 기본 목소리도 이 값입니다.</small>
        </label>
        <ComposeDefaults speed={values.narrationSpeed} font={values.subtitleFont} />
        <label className="field">
          <span>이 채널의 월 비용 한도 (USD)</span>
          <input type="number" name="monthlyUsd" min={1} max={100} step={1} defaultValue={values.monthlyUsd} required />
          <small className="muted">이번 달 이 채널에 쓴 예상 비용이 여기에 닿으면 다음 달까지 새로 만들지 않습니다.</small>
        </label>
      </div>
      {state.error ? <p className="error">{state.error}</p> : null}
      {state.saved && !pending ? <p className="ok small">저장했습니다.</p> : null}
      <button type="submit" disabled={pending}>
        {pending ? "저장 중…" : "자동 운전 저장"}
      </button>
    </form>
  );
}

export function MakeNowButton({ slug, disabled, cost }: { slug: string; disabled: boolean; cost: number }) {
  const [state, formAction, pending] = useActionState<IdeaActionState, FormData>(makeShortNowAction, {});
  return (
    <form action={formAction} className="stack">
      <input type="hidden" name="slug" value={slug} />
      <button type="submit" className="secondary" disabled={disabled || pending}>
        {pending ? "요청 중…" : `지금 한 편 만들기 (약 $${cost.toFixed(2)})`}
      </button>
      {state.error ? <p className="error small">{state.error}</p> : null}
      {state.saved && !pending ? <p className="ok small">시작했습니다. 1~2분 뒤 아래 기록에 나타납니다.</p> : null}
    </form>
  );
}
