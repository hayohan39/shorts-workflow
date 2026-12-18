"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { planTimeline } from "@/pipeline/compose/timeline";
import type { Scene } from "@/pipeline/script/schema";

export interface PreviewScene {
  scene: Scene;
  /** 만든 장면 파일(없으면 아직 만들기 전). */
  url: string | null;
  video: boolean;
}

/**
 * 작업실 가운데의 휴대폰 미리보기.
 *   - 완성 영상: 합성한 영상을 그대로 재생한다.
 *   - 장면 미리보기: 내레이션을 틀면 합성과 같은 규칙(planTimeline: 글자 수 비율)으로 장면이 넘어간다.
 *     자막은 장면 내레이션을 대략 보여 준다(실제 줄바꿈·강조는 합성 때 정해진다).
 */
export function PhonePreview({
  finalUrl,
  finalCaption,
  scenes,
  narrationUrl,
}: {
  finalUrl: string | null;
  finalCaption: string | null;
  scenes: PreviewScene[];
  narrationUrl: string | null;
}) {
  const [mode, setMode] = useState<"final" | "scenes">(finalUrl ? "final" : "scenes");
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [spoken, setSpoken] = useState<number | null>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const timeline = useMemo(
    () => (spoken && scenes.length ? planTimeline(scenes.map((item) => item.scene), spoken) : null),
    [scenes, spoken],
  );
  const current = scenes[Math.min(index, scenes.length - 1)];

  // 재생 중에는 내레이션 시각에 맞는 장면으로 넘긴다.
  useEffect(() => {
    const element = audio.current;
    if (!element || !timeline) return;
    const onTime = () => {
      const at = timeline.scenes.findIndex((item) => element.currentTime < item.start + item.duration);
      setIndex(at === -1 ? timeline.scenes.length - 1 : at);
    };
    element.addEventListener("timeupdate", onTime);
    return () => element.removeEventListener("timeupdate", onTime);
  }, [timeline]);

  function jump(next: number) {
    setIndex(next);
    const element = audio.current;
    const start = timeline?.scenes[next]?.start;
    if (element && start !== undefined) element.currentTime = start;
  }

  function toggle() {
    const element = audio.current;
    if (!element) return;
    if (element.paused) void element.play();
    else element.pause();
  }

  return (
    <div className="preview">
      {finalUrl && scenes.length ? (
        <div className="segmented" role="tablist" aria-label="미리보기">
          <button type="button" role="tab" aria-selected={mode === "final"} onClick={() => setMode("final")}>
            완성 영상
          </button>
          <button type="button" role="tab" aria-selected={mode === "scenes"} onClick={() => setMode("scenes")}>
            장면 미리보기
          </button>
        </div>
      ) : null}

      <div className="device">
        <div className="device-screen">
          {mode === "final" && finalUrl ? (
            <video key={finalUrl} className="device-media" controls playsInline preload="metadata" src={finalUrl} />
          ) : current ? (
            <>
              {current.url ? (
                current.video ? (
                  <video key={current.url} className="device-media" src={current.url} muted loop autoPlay playsInline />
                ) : (
                  // 검토용 원본을 그대로 보여 준다(이미지 최적화 비용 없음). 화면을 꽉 채우게 배경으로 깐다.
                  <span className="device-media device-image" style={{ backgroundImage: `url("${current.url}")` }} />
                )
              ) : (
                <span className="device-empty">
                  <strong>{current.scene.no}번 장면</strong>
                  아직 만들기 전입니다
                </span>
              )}
              <span className="device-tag">
                장면 {current.scene.no} / {scenes.length}
              </span>
              <span className="device-subtitle">{current.scene.narration}</span>
              <span className="device-dots">
                {scenes.map((item, i) => (
                  <button
                    key={item.scene.no}
                    type="button"
                    aria-label={`${item.scene.no}번 장면`}
                    className={i === index ? "on" : i < index ? "past" : undefined}
                    onClick={() => jump(i)}
                  />
                ))}
              </span>
            </>
          ) : (
            <span className="device-empty">
              <strong>미리보기</strong>
              대본을 만들면 장면이 여기에 나옵니다
            </span>
          )}
        </div>
      </div>

      {mode === "final" && finalUrl ? (
        <p className="preview-caption">{finalCaption}</p>
      ) : scenes.length ? (
        <div className="preview-controls">
          <button type="button" className="secondary" onClick={() => jump(Math.max(0, index - 1))} aria-label="앞 장면">
            ‹
          </button>
          {narrationUrl ? (
            <button type="button" onClick={toggle}>
              {playing ? "멈춤" : "▶ 내레이션과 보기"}
            </button>
          ) : (
            <span className="muted small">내레이션을 만들면 함께 들을 수 있습니다</span>
          )}
          <button
            type="button"
            className="secondary"
            onClick={() => jump(Math.min(scenes.length - 1, index + 1))}
            aria-label="다음 장면"
          >
            ›
          </button>
        </div>
      ) : null}
      {narrationUrl ? (
        <audio
          ref={audio}
          src={narrationUrl}
          preload="metadata"
          onLoadedMetadata={(event) => setSpoken(event.currentTarget.duration)}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
        />
      ) : null}
    </div>
  );
}
