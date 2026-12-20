"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type TouchEvent } from "react";
import { buildCues, captionGroups, lineMaxFor, SUBTITLE_FONT } from "@/pipeline/compose/ass";
import { planTimeline } from "@/pipeline/compose/timeline";
import { NARRATION_SPEED, type Scene } from "@/pipeline/script/schema";
import { CaptionLines, ComposeSettings, type ComposeEdit, type ComposeValues } from "./compose-settings";

/** 쇼츠 화면처럼 보이기 위한 채널·제목. */
export interface ShortsInfo {
  channel: string;
  emoji: string | null;
  title: string;
}

export interface PreviewScene {
  scene: Scene;
  /** 만든 장면 파일(없으면 아직 만들기 전). */
  url: string | null;
  video: boolean;
}

/**
 * 작업실 가운데의 휴대폰 미리보기.
 *   - 쇼츠 화면: 완성 영상 위에 유튜브 쇼츠의 버튼·채널·제목을 겹쳐, 올라갔을 때 모습과 자막이 가려지지 않는지 본다.
 *   - 완성 영상: 합성한 영상을 그대로 재생한다.
 *   - 장면 미리보기: 내레이션을 틀면 합성과 같은 규칙(planTimeline: 글자 수 비율)으로 장면이 넘어가고,
 *     자막도 합성과 같은 규칙(buildCues: 문장·줄 나누기, 글씨 크기)으로 띄운다.
 *   - edit 를 주면 아래에 "편집"(배속·자막 크기)이 붙고, 슬라이더를 움직이면 장면 미리보기에 바로 반영된다.
 */
export function PhonePreview({
  finalUrl,
  finalCaption,
  scenes,
  narrationUrl,
  shorts = null,
  emptyHint = "대본을 만들면 장면이 여기에 나옵니다",
  edit = null,
}: {
  finalUrl: string | null;
  finalCaption: string | null;
  scenes: PreviewScene[];
  narrationUrl: string | null;
  /** 주면(검수 단계) 완성 영상을 쇼츠 화면으로 먼저 보여 준다. */
  shorts?: ShortsInfo | null;
  /** 보여 줄 영상·장면이 아직 없을 때 안내 */
  emptyHint?: string;
  /** 배속·자막 크기 편집. 없으면 기본값으로 보여 준다. */
  edit?: ComposeEdit | null;
}) {
  const modes = [
    ...(finalUrl && shorts ? [{ id: "shorts" as const, label: "쇼츠 화면" }] : []),
    ...(finalUrl ? [{ id: "final" as const, label: "완성 영상" }] : []),
    ...(scenes.length ? [{ id: "scenes" as const, label: "장면" }] : []),
  ];
  const [mode, setMode] = useState<"shorts" | "final" | "scenes">(modes[0]?.id ?? "scenes");
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [spoken, setSpoken] = useState<number | null>(null);
  /** 영상 시각(배속을 적용한 시각, 초). 자막을 고르는 데 쓴다. */
  const [now, setNow] = useState(0);
  const [values, setValues] = useState<ComposeValues>(
    edit?.saved ?? { narrationSpeed: NARRATION_SPEED.default, subtitleFont: SUBTITLE_FONT.default },
  );
  const speed = values.narrationSpeed;
  const audio = useRef<HTMLAudioElement>(null);
  // 합성과 같이 배속을 적용한 내레이션 길이로 장면·자막 시간을 나눈다. 오디오 시각 = 영상 시각 × 배속.
  const timeline = useMemo(
    () => (spoken && scenes.length ? planTimeline(scenes.map((item) => item.scene), spoken / speed) : null),
    [scenes, spoken, speed],
  );
  const lineMax = lineMaxFor(values.subtitleFont);
  const cues = useMemo(() => (timeline ? buildCues(timeline, lineMax) : null), [timeline, lineMax]);
  const current = scenes[Math.min(index, scenes.length - 1)];
  const scene = timeline?.scenes[Math.min(index, timeline.scenes.length - 1)];
  // 보이는 자막: 지금 시각의 자막이 이 장면 안이면 그것, 아니면(멈춘 채 장면을 옮겼을 때) 이 장면의 첫 자막.
  const caption =
    cues && scene
      ? (cues.find((cue) => now >= cue.start && now < cue.end && cue.start >= scene.start && cue.start < scene.start + scene.duration) ??
          cues.find((cue) => cue.start >= scene.start))?.lines
      : current
        ? captionGroups(current.scene.narration, lineMax)[0]
        : undefined;

  // 배속을 바꾸면 재생 중인 내레이션도 바로 그 빠르기로.
  useEffect(() => {
    if (audio.current) audio.current.playbackRate = speed;
  }, [speed]);

  // 화면이 준비되기 전에 내레이션 길이를 이미 읽었으면(loadedmetadata 를 놓침) 여기서 읽는다.
  useEffect(() => {
    const element = audio.current;
    if (element && element.readyState >= 1 && element.duration > 0) setSpoken(element.duration);
  }, [narrationUrl]);

  // 재생 중에는 내레이션 시각에 맞는 장면으로 넘긴다(멈춰 있을 때 화살표·밀기로 옮긴 장면은 그대로 둔다).
  useEffect(() => {
    const element = audio.current;
    if (!element || !timeline) return;
    const onTime = () => {
      if (element.paused) return;
      const at = element.currentTime / speed;
      setNow(at);
      const found = timeline.scenes.findIndex((item) => at < item.start + item.duration);
      setIndex(found === -1 ? timeline.scenes.length - 1 : found);
    };
    element.addEventListener("timeupdate", onTime);
    return () => element.removeEventListener("timeupdate", onTime);
  }, [timeline, speed]);

  function jump(next: number) {
    setIndex(next);
    const element = audio.current;
    const start = timeline?.scenes[next]?.start;
    // 오디오는 요청한 시각보다 살짝 앞에 멈출 수 있어(앞 장면으로 되돌아감), 장면 안쪽으로 조금 들어간 곳을 고른다.
    if (element && start !== undefined) {
      element.currentTime = (start + 0.05) * speed;
      setNow(start + 0.05);
    }
  }

  // 편집 값을 바꾸면 장면 미리보기로 넘어가 바로 보이게 한다.
  function changeValues(next: ComposeValues) {
    setValues(next);
    if (scenes.length) setMode("scenes");
  }

  // 휴대폰: 장면 미리보기를 좌우로 밀어 넘긴다(세로 스크롤은 그대로).
  const touch = useRef<{ x: number; y: number } | null>(null);
  function onTouchStart(event: TouchEvent) {
    const point = event.touches[0];
    touch.current = { x: point.clientX, y: point.clientY };
  }
  function onTouchEnd(event: TouchEvent) {
    const from = touch.current;
    touch.current = null;
    if (!from || mode !== "scenes" || !scenes.length) return;
    const point = event.changedTouches[0];
    const dx = point.clientX - from.x;
    if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(point.clientY - from.y)) return;
    jump(dx < 0 ? Math.min(scenes.length - 1, index + 1) : Math.max(0, index - 1));
  }

  function toggle() {
    const element = audio.current;
    if (!element) return;
    if (element.paused) void element.play();
    else element.pause();
  }

  return (
    <div className="preview">
      {modes.length > 1 ? (
        <div className="segmented" role="tablist" aria-label="미리보기">
          {modes.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={mode === item.id}
              onClick={() => setMode(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}

      <div className="device">
        <div
          className={mode === "scenes" ? "device-screen device-swipe" : "device-screen"}
          onTouchStart={onTouchStart}
          onTouchEnd={onTouchEnd}
        >
          {mode === "shorts" && finalUrl && shorts ? (
            <ShortsScreen url={finalUrl} info={shorts} />
          ) : mode === "final" && finalUrl ? (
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
              {caption ? (
                <span className="device-subtitle" style={{ "--font": values.subtitleFont } as CSSProperties}>
                  <CaptionLines lines={caption} />
                </span>
              ) : null}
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
              {emptyHint}
            </span>
          )}
        </div>
      </div>

      {mode === "shorts" ? (
        <p className="preview-caption">🔊 눌러서 소리와 함께 재생 · 자막이 버튼·제목에 가리지 않는지 보세요</p>
      ) : mode === "final" && finalUrl ? (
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
          onLoadedMetadata={(event) => {
            event.currentTarget.playbackRate = speed;
            setSpoken(event.currentTarget.duration);
          }}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
        />
      ) : null}
      {edit ? <ComposeSettings edit={edit} values={values} onChange={changeValues} /> : null}
    </div>
  );
}

/** 유튜브 쇼츠 화면 흉내: 화면을 누르면 소리와 함께 재생·멈춤, 아래 빨간 진행 막대. 댓글·제목은 옆의 설명·댓글 창으로 이어진다. */
function ShortsScreen({ url, info }: { url: string; info: ShortsInfo }) {
  const video = useRef<HTMLVideoElement>(null);
  const [paused, setPaused] = useState(true);
  const [progress, setProgress] = useState(0);
  const toggle = () => {
    const element = video.current;
    if (!element) return;
    if (element.paused) void element.play();
    else element.pause();
  };
  return (
    <>
      <video
        ref={video}
        className="device-media"
        src={url}
        playsInline
        preload="metadata"
        loop
        onClick={toggle}
        onPlay={() => setPaused(false)}
        onPause={() => setPaused(true)}
        onTimeUpdate={(event) => {
          const element = event.currentTarget;
          setProgress(element.duration ? element.currentTime / element.duration : 0);
        }}
      />
      {paused ? (
        <button type="button" className="shorts-play" onClick={toggle} aria-label="소리와 함께 재생">
          ▶
        </button>
      ) : null}
      <div className="shorts-top" aria-hidden>
        <span>Shorts</span>
        <span>⌕ ⋮</span>
      </div>
      <div className="shorts-rail">
        <span>
          <i aria-hidden>👍</i>좋아요
        </span>
        <span>
          <i aria-hidden>👎</i>싫어요
        </span>
        <a href="#yt-comments">
          <i aria-hidden>💬</i>댓글
        </a>
        <span>
          <i aria-hidden>↗</i>공유
        </span>
        <span>
          <i aria-hidden>⟳</i>리믹스
        </span>
      </div>
      <div className="shorts-bottom">
        <div className="shorts-channel">
          <span className="shorts-avatar" aria-hidden>
            {info.emoji ?? info.channel.slice(0, 1)}
          </span>
          <b>@{info.channel}</b>
          <span className="shorts-subscribe">구독</span>
        </div>
        <a href="#yt-description" className="shorts-title">
          {info.title}
        </a>
        <div className="shorts-sound">♪ 원본 사운드 · {info.channel}</div>
      </div>
      <div className="shorts-progress" aria-hidden>
        <i style={{ width: `${progress * 100}%` }} />
      </div>
    </>
  );
}
