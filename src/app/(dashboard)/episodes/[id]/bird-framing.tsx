"use client";

import Image from "next/image";
import { useActionState, useRef, useState } from "react";
import { isFocus, previewAt, SAMPLE_RATE, type Focus, type Framing, type Point } from "@/pipeline/clips/focus";
import { saveFramingAction } from "../../clips/actions";

const percent = (x: number) => `${x * 100}%`;

/** 원본 위에 합성에 남는 영역을 표시한다. 영상 시간은 배속을 적용하기 전의 원본 기준이다. */
export function BirdFraming({ episodeId, assetId, url, video, automatic, saved, editable }: {
  episodeId: number; assetId: number; url: string; video: boolean;
  automatic?: Focus; saved: Framing; editable: boolean;
}) {
  const [mode, setMode] = useState<Framing>(saved);
  const [state, action, pending] = useActionState(saveFramingAction, {});
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const player = useRef<HTMLVideoElement>(null);
  const track = mode === "auto" ? automatic : isFocus(mode) ? mode : undefined;
  const frame = track && previewAt(track, time);
  const changed = JSON.stringify(mode) !== JSON.stringify(saved);
  const index = Math.min(Math.round(time * SAMPLE_RATE), (track?.points.length ?? 1) - 1);

  function seek(seconds: number) {
    if (!player.current) return;
    player.current.pause();
    player.current.currentTime = seconds;
    setTime(seconds);
  }

  function place(point: Point) {
    const points = track ? [...track.points] : [point];
    points[index] = point;
    if (points.length > 1) seek(index / SAMPLE_RATE);
    setMode({ width: track?.width ?? 0.65, height: track?.height ?? 0.9, points });
  }

  return (
    <form action={action} className="bird-frame stack">
      <input type="hidden" name="id" value={episodeId} />
      <input type="hidden" name="asset" value={assetId} />
      <input type="hidden" name="framing" value={JSON.stringify(mode)} />
      <div className="small">
        {mode === "auto" ? automatic ? "자동 추적" : "추적 정보 없음 · 전체 표시" :
          mode === "whole" ? "원본 전체" : mode.points.length > 1 ? "추적 위치 보정" : "직접 지정"}
        {track && " · 테두리 안쪽이 영상에 들어갑니다."}
      </div>
      <div className="bird-source">
        {video ? (
          <video ref={player} muted playsInline preload="metadata" src={url}
            onLoadedMetadata={e => setDuration(e.currentTarget.duration)}
            onTimeUpdate={e => setTime(e.currentTarget.currentTime)}
            onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />
        ) : <Image src={url} width={720} height={720} alt="구도를 조정할 새 사진" unoptimized />}
        {track && frame && <>
          <span className="bird-window" style={{
            left: percent(frame.corner.x), top: percent(frame.corner.y), width: percent(track.width), height: percent(track.height),
          }} />
          <span className="bird-target" style={{ left: percent(frame.center.x), top: percent(frame.center.y) }} />
        </>}
        {editable && <button type="button" className="bird-place" disabled={pending} aria-label="새 위치 지정"
          onClick={e => {
            const rect = e.currentTarget.getBoundingClientRect();
            if (e.detail) place({ x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height });
            else place({ x: 0.5, y: 0.5 });
          }} />}
      </div>
      {video && <div className="bird-row">
        <button type="button" className="secondary" onClick={() => playing ? player.current?.pause() : void player.current?.play()}>
          {playing ? "정지" : "재생"}
        </button>
        <input aria-label="원본 재생 위치" type="range" min={0} max={duration} step={0.01}
          value={time} onChange={e => seek(Number(e.target.value))} />
        <span>{time.toFixed(1)}초</span>
      </div>}
      {editable && <>
        <p className="small muted">{track && track.points.length > 1
          ? "영상을 멈추고 새를 누르면 가까운 0.5초 지점만 보정합니다. 크기는 장면 전체에 적용됩니다."
          : "새를 누르면 장면 전체의 초점이 그 위치에 고정됩니다."}</p>
        <div className="bird-row">
          {automatic && <button type="button" className="secondary" onClick={() => setMode("auto")}>자동 복원</button>}
          <button type="button" className="secondary" onClick={() => setMode("whole")}>전체 표시</button>
          {video && track && track.points.length > 1 && frame &&
            <button type="button" className="secondary" onClick={() => setMode({ ...track, points: [frame.center] })}>위치 고정</button>}
        </div>
        {track && (["width", "height"] as const).map(key =>
          <label key={key} className="bird-row small">{key === "width" ? "너비" : "높이"}
            <input type="range" min="25" max="100" value={Math.round(track[key] * 100)}
              onChange={e => setMode({ ...track, [key]: Number(e.target.value) / 100 })} />
            {Math.round(track[key] * 100)}%
          </label>)}
        <button disabled={!changed || pending}>{pending ? "저장 중…" : "이 장면 구도 저장"}</button>
        {state.error && <p role="alert" className="error">{state.error}</p>}
        {changed ? <p className="small warn">합성 전에 구도를 저장하세요.</p>
          : state.saved && <p role="status" className="small">저장했습니다. 영상 합성을 실행하면 반영됩니다.</p>}
      </>}
    </form>
  );
}
