"use client";

import { useState, type CSSProperties } from "react";
import { captionGroups, lineMaxFor, SUBTITLE_FONT } from "@/pipeline/compose/ass";
import { NARRATION_SPEED } from "@/pipeline/script/schema";

/** 채널의 내레이션 배속·자막 크기 기본값 고르기. 채널 설정과 자동 운전 화면이 같이 쓴다. */
export function ComposeDefaults({ speed: savedSpeed, font: savedFont, music = false }: { speed: number; font: number; music?: boolean }) {
  const [speed, setSpeed] = useState(savedSpeed);
  const [font, setFont] = useState(savedFont);
  return (
    <>
      {music ? (
        // 하박은 내레이션이 없어 배속을 쓰지 않는다(저장 값은 그대로 둔다).
        <input type="hidden" name="narrationSpeed" value={savedSpeed} />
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
    </>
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
