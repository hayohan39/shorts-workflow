"use client";

import { useActionState, useState } from "react";
import { narrationAction, type RunStepState } from "../../actions";

export interface NarrationItem {
  id: number;
  url: string;
  voiceName: string;
  voiceModel: string;
  credits: number;
  createdAt: string;
}

interface VoiceOption {
  id: string;
  label: string;
  provider: string;
}

interface ModelOption extends VoiceOption {
  /** 1회 예상 ManyMotions 크레딧(Google 은 0) */
  credits: number;
}

/** 내레이션: 목소리를 골라 만들고, 들어 보고, 마음에 안 들면 다른 목소리로 다시 만든다. */
export function NarrationPanel({
  episodeId,
  voices,
  models,
  defaultVoiceId,
  defaultModel,
  narrations,
  canRun,
  blockedReason,
  googleUsage,
  samples,
}: {
  episodeId: number;
  voices: VoiceOption[];
  models: ModelOption[];
  defaultVoiceId: string;
  defaultModel: string;
  narrations: NarrationItem[];
  canRun: boolean;
  blockedReason: string | null;
  /** 이번 달 Google 음성 글자 수 / 무료 한도 */
  googleUsage: { used: number; limit: number };
  /** 목소리 → 미리 듣기 샘플 주소(설정에서 만든 것) */
  samples: Record<string, string>;
}) {
  const [state, formAction, pending] = useActionState<RunStepState, FormData>(narrationAction, {});
  const [modelId, setModelId] = useState(defaultModel);
  const model = models.find((item) => item.id === modelId) ?? models[0];
  const choices = voices.filter((voice) => voice.provider === model.provider);
  const [voiceId, setVoiceId] = useState(defaultVoiceId);
  // 모델을 바꿔 제공처가 달라지면 그 제공처의 첫 목소리로 바꾼다.
  const selectedVoice = choices.some((voice) => voice.id === voiceId) ? voiceId : choices[0]?.id;
  const google = model.provider === "google";
  const cost = google
    ? `무료 · 이번 달 ${googleUsage.used.toLocaleString("ko-KR")}/${googleUsage.limit.toLocaleString("ko-KR")}자`
    : `약 ${model.credits}크레딧`;

  return (
    <section>
      <h2>내레이션</h2>
      {narrations.length ? (
        <ul className="narrations">
          {narrations.map((item, index) => (
            <li key={item.id}>
              <div className="small">
                {index === 0 ? <strong>사용할 내레이션 · </strong> : null}
                {item.voiceName} · {item.voiceModel} · {item.credits ? `${item.credits}크레딧` : "무료"} · {item.createdAt}
              </div>
              <audio controls preload="none" src={item.url} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">아직 만든 내레이션이 없습니다.</p>
      )}

      <form action={formAction} className="stack">
        <input type="hidden" name="id" value={episodeId} />
        <label className="field">
          <span>음성 모델</span>
          <select name="voiceModel" value={model.id} onChange={(event) => setModelId(event.target.value)}>
            {models.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>목소리</span>
          <select name="voiceId" value={selectedVoice} onChange={(event) => setVoiceId(event.target.value)}>
            {choices.map((voice) => (
              <option key={voice.id} value={voice.id}>
                {voice.label}
              </option>
            ))}
          </select>
          {selectedVoice && samples[selectedVoice] ? (
            <audio key={selectedVoice} controls preload="none" src={samples[selectedVoice]} />
          ) : null}
          <small className="muted">
            {!google
              ? "목소리는 ManyMotions·ElevenLabs 웹에서 미리 들어 보고 고르세요."
              : selectedVoice && samples[selectedVoice]
                ? "고른 목소리의 샘플입니다. 마음에 안 들면 다른 목소리로 다시 만드세요(무료 한도 안)."
                : "설정 → 목소리 미리 듣기에서 샘플을 만들면 여기서 들어 볼 수 있습니다."}
          </small>
        </label>
        <button type="submit" disabled={!canRun || pending}>
          {pending ? "요청 중…" : `${narrations.length ? "이 목소리로 다시 만들기" : "내레이션 만들기"} (${cost})`}
        </button>
        {blockedReason ? <p className="warn small">{blockedReason}</p> : null}
        {state.error ? <p className="error">{state.error}</p> : null}
      </form>
    </section>
  );
}
