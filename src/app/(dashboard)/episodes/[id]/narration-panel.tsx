"use client";

import { useActionState, useRef, useState } from "react";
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
  /** 목록에 크게 보일 이름과 설명(예: "Kore", "여성 · 단단하고 또렷함"). 없으면 label. */
  name?: string;
  detail?: string;
}

type ModelOption = Pick<VoiceOption, "id" | "label" | "provider">;

/** 내레이션: 목소리를 골라 만들고, 들어 보고, 마음에 안 들면 다른 목소리로 다시 만든다. */
export function NarrationPanel({
  episodeId,
  voices,
  models,
  defaultVoiceId,
  defaultModel,
  narrations,
  canRun,
  editable = true,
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
  /** false 면(영상 승인 뒤 등) 지금 내레이션만 보여 주고 목소리 고르기는 숨긴다. */
  editable?: boolean;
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
  const usage = `이번 달 ${Math.round((googleUsage.used / googleUsage.limit) * 100)}% 사용`;
  // 샘플은 하나만 재생한다. 같은 목소리를 다시 누르면 멈춘다.
  const player = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [current, ...older] = narrations;

  function preview(id: string) {
    const url = samples[id];
    if (!url) return;
    player.current ??= new Audio();
    const audio = player.current;
    if (playing === id) {
      audio.pause();
      setPlaying(null);
      return;
    }
    audio.src = url;
    audio.onended = () => setPlaying(null);
    void audio.play();
    setPlaying(id);
  }

  return (
    <section id="voice" className="ws-card">
      <div className="ws-card-head">
        <div>
          <h2>목소리</h2>
          <p className="ws-hint">무료 · {usage}</p>
        </div>
      </div>
      {current ? (
        <div className="narration-now">
          <div className="small">
            <strong>지금 쓰는 내레이션</strong> · {current.voiceName} · {current.createdAt}
          </div>
          <audio controls preload="none" src={current.url} />
          {older.length ? (
            <details className="ws-fold">
              <summary>이전 내레이션 {older.length}개</summary>
              <ul className="narrations">
                {older.map((item) => (
                  <li key={item.id}>
                    <div className="small muted">
                      {item.voiceName} · {item.createdAt}
                    </div>
                    <audio controls preload="none" src={item.url} />
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      ) : null}

      {editable ? (
        <form action={formAction} className="stack">
          <input type="hidden" name="id" value={episodeId} />
          {models.length > 1 ? (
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
          ) : (
            <input type="hidden" name="voiceModel" value={model.id} />
          )}
          <div className="voice-list" role="radiogroup" aria-label="목소리">
            {choices.map((voice) => {
              const checked = voice.id === selectedVoice;
              return (
                <label key={voice.id} className={checked ? "voice-option voice-on" : "voice-option"}>
                  <input
                    type="radio"
                    name="voiceId"
                    value={voice.id}
                    checked={checked}
                    onChange={() => setVoiceId(voice.id)}
                    className="sr-only"
                  />
                  <button
                    type="button"
                    className="voice-play"
                    disabled={!samples[voice.id]}
                    onClick={() => preview(voice.id)}
                    aria-label={`${voice.name ?? voice.label} 미리 듣기`}
                    title={samples[voice.id] ? "미리 듣기" : "설정 → 목소리 미리 듣기에서 샘플을 만들면 들을 수 있습니다"}
                  >
                    {playing === voice.id ? "■" : "▶"}
                  </button>
                  <span className="voice-text">
                    <strong>{voice.name ?? voice.label}</strong>
                    {voice.detail ? <small>{voice.detail}</small> : null}
                  </span>
                  {current && current.voiceName === voice.name ? <span className="badge">지금</span> : null}
                </label>
              );
            })}
          </div>
          <button type="submit" disabled={!canRun || pending}>
            {pending ? "요청 중…" : narrations.length ? "이 목소리로 다시 읽기 · 무료" : "내레이션 만들기 · 무료"}
          </button>
          {blockedReason ? <p className="muted small">{blockedReason}</p> : null}
          {state.error ? <p className="error">{state.error}</p> : null}
        </form>
      ) : null}
    </section>
  );
}
