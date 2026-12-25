"use client";

import { useActionState, useState } from "react";
import { ComposeDefaults } from "@/components/compose-defaults";
import { LengthSelect } from "@/components/length-select";
import type { Channel } from "@/pipeline/channels";
import { TARGET_SECONDS, type LengthRange } from "@/pipeline/script/schema";
import { ROUTE_ICONS, ROUTE_LABELS } from "@/pipeline/workflow";
import { updateChannelAction, type ChannelSettingsState } from "../../actions";

export function ChannelSettingsForm({
  channel,
  nameMax,
  limits,
}: {
  channel: Channel;
  nameMax: number;
  limits: { notice: number; footer: number };
}) {
  const [state, formAction, pending] = useActionState<ChannelSettingsState, FormData>(updateChannelAction, {});
  const music = channel.route === "music";
  const [range, setRange] = useState(channel.lengthRange);
  const [seconds, setSeconds] = useState(channel.defaultSeconds);
  return (
    <form action={formAction} className="stack">
      <input type="hidden" name="slug" value={channel.slug} />
      <div className="row channel-name-fields">
        <label className="field emoji-field">
          <span>아이콘</span>
          <input name="emoji" maxLength={8} defaultValue={channel.emoji} />
        </label>
        <label className="field grow">
          <span>채널 이름</span>
          <input name="name" required maxLength={nameMax} defaultValue={channel.name} />
        </label>
      </div>
      <p className="small channel-route">
        제작 방식:{" "}
        <strong>
          {ROUTE_ICONS[channel.route]} {ROUTE_LABELS[channel.route]}
        </strong>
        <span className="muted"> · 채널 특성이라 바꾸지 않습니다. 새 쇼츠에서 한 편만 다른 방식으로 만들 수는 있습니다.</span>
      </p>
      <fieldset className="field length-range">
        <legend>영상 길이 범위</legend>
        <div className="length-range-row">
          {(
            [
              ["lengthMin", "최소", "min"],
              ["lengthTarget", "적정", "target"],
              ["lengthMax", "최대", "max"],
            ] as const
          ).map(([name, label, key]) => (
            <label key={name} className="field">
              <span className="small">{label}</span>
              <select
                name={name}
                value={range[key]}
                onChange={(event) => setRange((before) => fitRange({ ...before, [key]: Number(event.target.value) }, key))}
              >
                {TARGET_SECONDS.map((seconds) => (
                  <option key={seconds} value={seconds}>
                    {seconds}초
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
        <small className="muted">
          {music
            ? "자동을 고르면 적정 길이에서 앞뒤 5초 이내로 노래 길이를 추천합니다. 최소·최대 범위를 넘지 않습니다."
            : "길이 “자동”이면 적정 길이 안팎(±5초)으로 대본을 쓰고 최대 길이를 넘기지 않습니다. 쇼츠마다 고르는 길이도 최소~최대 안에서 고릅니다."}
        </small>
      </fieldset>
      <LengthSelect
        name="defaultSeconds"
        label="기본 영상 길이"
        defaultValue={seconds}
        onChange={setSeconds}
        range={range}
        scenes={!music}
        hint={
          music
            ? "새 추천의 노래 시나리오와 Suno 프롬프트에 반영됩니다. 실제 쇼츠 길이는 올린 음원을 따릅니다."
            : "새 쇼츠의 기본 길이입니다. 자동이면 적정 길이에 맞춰 Claude 가 길이와 장면 수를 정합니다. 쇼츠마다 바꿀 수 있습니다."
        }
      />
      <label className="field">
        <span>유튜브 채널 ID</span>
        <input
          name="youtubeChannelId"
          defaultValue={channel.youtubeChannelId ?? ""}
          placeholder="UC로 시작하는 24자"
          autoComplete="off"
          spellCheck={false}
        />
        <small className="muted">
          자동 업로드는 토큰의 채널이 이 ID 와 같을 때만 올립니다. 비워 두면 자동 업로드를 하지 않습니다.
        </small>
      </label>
      <ComposeDefaults speed={channel.narrationSpeed} font={channel.subtitleFont} music={music} />
      <label className="field">
        <span>영상 고지 문구</span>
        <input
          name="videoNotice"
          maxLength={limits.notice}
          defaultValue={channel.videoNotice}
          placeholder="비우면 띄우지 않습니다"
        />
        <small className="muted">영상 위쪽에 계속 띄우는 짧은 문구입니다(예: ※ 의학적 조언이 아닙니다).</small>
      </label>
      <label className="field">
        <span>설명란 끝 문구</span>
        <textarea name="descriptionFooter" rows={3} maxLength={limits.footer} defaultValue={channel.descriptionFooter} />
        <small className="muted">새로 만드는 대본의 유튜브 설명란 맨 끝에 붙습니다. 비우면 붙이지 않습니다.</small>
      </label>
      {state.error ? <p className="error">{state.error}</p> : null}
      {state.saved && !pending ? <p className="ok small">저장했습니다.</p> : null}
      <button type="submit" disabled={pending}>
        {pending ? "저장 중…" : "저장"}
      </button>
    </form>
  );
}

/** 하나를 바꾸면 최소 ≤ 적정 ≤ 최대가 되게 나머지를 맞춘다(바꾼 값은 그대로). */
function fitRange(range: LengthRange, changed: keyof LengthRange): LengthRange {
  const { min, target, max } = range;
  if (changed === "min") return { min, target: Math.max(target, min), max: Math.max(max, min) };
  if (changed === "max") return { min: Math.min(min, max), target: Math.min(target, max), max };
  return { min: Math.min(min, target), target, max: Math.max(max, target) };
}
