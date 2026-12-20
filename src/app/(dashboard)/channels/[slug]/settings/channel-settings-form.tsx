"use client";

import { useActionState, useState, type CSSProperties } from "react";
import { LengthSelect } from "@/components/length-select";
import type { Channel } from "@/pipeline/channels";
import { captionGroups, lineMaxFor, SUBTITLE_FONT } from "@/pipeline/compose/ass";
import { NARRATION_SPEED, TARGET_SECONDS, type LengthRange } from "@/pipeline/script/schema";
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
  const [font, setFont] = useState(channel.subtitleFont);
  const [speed, setSpeed] = useState(channel.narrationSpeed);
  const music = channel.route === "music";
  const [range, setRange] = useState(channel.lengthRange);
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
      {channel.route === "music" ? (
        // 하박은 음원 전체 길이가 쇼츠 길이라 길이 설정을 쓰지 않는다(저장 값은 그대로 둔다).
        <>
          <input type="hidden" name="defaultSeconds" value={channel.defaultSeconds ?? ""} />
          <input type="hidden" name="lengthMin" value={channel.lengthRange.min} />
          <input type="hidden" name="lengthTarget" value={channel.lengthRange.target} />
          <input type="hidden" name="lengthMax" value={channel.lengthRange.max} />
        </>
      ) : (
        <>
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
              길이 &ldquo;자동&rdquo;이면 적정 길이 안팎(±5초)으로 대본을 쓰고 최대 길이를 넘기지 않습니다. 쇼츠마다 고르는 길이도
              최소~최대 안에서 고릅니다.
            </small>
          </fieldset>
          <LengthSelect
            key={`${range.min}-${range.target}-${range.max}`}
            name="defaultSeconds"
            label="기본 영상 길이"
            defaultValue={channel.defaultSeconds}
            range={range}
            hint="새 쇼츠의 기본 길이입니다. 자동이면 적정 길이에 맞춰 Claude 가 길이와 장면 수를 정합니다. 쇼츠마다 바꿀 수 있습니다."
          />
        </>
      )}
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
      {music ? (
        // 하박은 내레이션이 없어 배속을 쓰지 않는다(저장 값은 그대로 둔다).
        <input type="hidden" name="narrationSpeed" value={channel.narrationSpeed} />
      ) : (
        <label className="field">
          <span>
            내레이션 배속 기본값 <output className="range-value">{speed.toFixed(1)}배</output>
          </span>
          <input
            type="range"
            name="narrationSpeed"
            min={NARRATION_SPEED.min}
            max={NARRATION_SPEED.max}
            step={NARRATION_SPEED.step}
            value={speed}
            onChange={(event) => setSpeed(Number(event.target.value))}
          />
          <small className="muted">
            새 쇼츠가 처음 쓰는 값입니다. 쇼츠마다 작업실 미리보기 아래 &ldquo;편집&rdquo;에서 들으면서 바꿀 수 있습니다.
            합성할 때 음 높이는 그대로 두고 빠르게 읽고, 대본 글자 수 기준도 배속만큼 늘어 영상 길이는 비슷하게 유지됩니다.
          </small>
        </label>
      )}
      <div className="field">
        <span>
          {music ? "가사 자막 크기" : "자막 크기"} 기본값{" "}
          <output className="range-value">
            {music ? font + 4 : font}px · 한 줄 {lineMaxFor(font)}자
          </output>
        </span>
        <div className="subtitle-setting">
          <input
            type="range"
            name="subtitleFont"
            aria-label="자막 크기"
            min={SUBTITLE_FONT.min}
            max={SUBTITLE_FONT.max}
            step={SUBTITLE_FONT.step}
            value={font}
            onChange={(event) => setFont(Number(event.target.value))}
          />
          <SubtitlePreview font={music ? font + 4 : font} lineMax={lineMaxFor(font)} />
        </div>
        <small className="muted">
          새 쇼츠가 처음 쓰는 값입니다({SUBTITLE_FONT.default}px 가 처음 크기). 쇼츠마다 작업실 미리보기 아래 &ldquo;편집&rdquo;에서
          보면서 바꿀 수 있습니다. 쇼츠에서 따로 고르지 않았으면 다음 합성부터 이 값을 씁니다.
        </small>
      </div>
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

const SAMPLE = "물기를 빨리 없애려고 얼굴을 세게 문지르는 습관, 누구나 한 번쯤 있죠.";

/** 세로 영상(1080×1920)에서 자막이 차지하는 크기를 줄여서 보여 준다(합성과 같은 나눔의 첫 자막). */
function SubtitlePreview({ font, lineMax }: { font: number; lineMax: number }) {
  return (
    <div className="subtitle-preview" aria-hidden style={{ "--font": font } as CSSProperties}>
      <span>{captionGroups(SAMPLE, lineMax)[0].join("\n")}</span>
    </div>
  );
}

/** 하나를 바꾸면 최소 ≤ 적정 ≤ 최대가 되게 나머지를 맞춘다(바꾼 값은 그대로). */
function fitRange(range: LengthRange, changed: keyof LengthRange): LengthRange {
  const { min, target, max } = range;
  if (changed === "min") return { min, target: Math.max(target, min), max: Math.max(max, min) };
  if (changed === "max") return { min: Math.min(min, max), target: Math.min(target, max), max };
  return { min: Math.min(min, target), target, max: Math.max(max, target) };
}
