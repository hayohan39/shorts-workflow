"use client";

import { useActionState, useRef, useState } from "react";
import { formatClock } from "@/lib/format";
import { LYRICS_MAX, moveLineStart, type LyricLine } from "@/pipeline/music/lyrics";
import { saveLyricLinesAction, saveLyricsAction, type LyricsState, type MusicActionState } from "../../music-actions";

/** 탭은 듣고 누르기까지 늦게 눌리는 만큼(초) 앞당겨 적는다. */
const TAP_LATENCY = 0.15;

/** 가사 붙여 넣기 → 저장하고 자동 맞추기(Actions, 받아쓰기 무료) + 제목·컨셉 짓기(Claude). 누르는 것이 실행 확인이다. */
export function LyricsForm({
  episodeId,
  lyrics,
  aligned,
  disabled,
  autoLabel,
}: {
  episodeId: number;
  lyrics: string;
  /** 이미 맞춘 줄이 있는가 */
  aligned: boolean;
  disabled: boolean;
  /** "자동 만들기" 버튼 글(예상 비용 포함). 없으면 버튼을 보이지 않는다. */
  autoLabel?: string | null;
}) {
  const [state, action, pending] = useActionState<LyricsState, FormData>(saveLyricsAction, {});
  return (
    <form action={action} className="stack">
      <input type="hidden" name="id" value={episodeId} />
      <label className="field">
        <span>가사</span>
        <textarea
          name="lyrics"
          rows={10}
          maxLength={LYRICS_MAX}
          defaultValue={state.lyrics ?? lyrics}
          placeholder={"[Verse]\n떡볶이 한 접시에 하루가 녹아\n매콤한 국물 위로 김이 올라\n[Chorus]\n…"}
          required
        />
        <small className="muted">
          Suno 곡 화면의 가사를 통째로 붙여 넣으세요. [Verse]·[Chorus] 같은 표시는 자동으로 뺍니다. 곡 전체에서 줄마다 시각을
          찾고, 고른 구간의 줄만 영상에 씁니다.
        </small>
      </label>
      {state.error ? <p className="error small">{state.error}</p> : null}
      <button type="submit" disabled={disabled || pending}>
        {pending
          ? "저장 중…"
          : `${aligned ? "저장하고 다시 맞추기" : "저장하고 자동 맞추기"} (3~6분 · 받아쓰기 무료 + 제목 짓기 Claude $0.01 미만)`}
      </button>
      {autoLabel ? (
        <>
          <button type="submit" name="mode" value="auto" className="secondary" disabled={disabled || pending}>
            {pending ? "저장 중…" : autoLabel}
          </button>
          <small className="muted">
            가사 맞추기 → 가사 확정 → 이미지 → 영상 합성을 한 번에 이어서 하고, 영상 검토에서 멈춥니다. 어긋난 가사·이미지는
            영상을 본 뒤 고쳐 다시 합성할 수 있습니다.
          </small>
        </>
      ) : null}
    </form>
  );
}

/**
 * 줄별 시각 조정: 재생하면서 지금 부르는 줄을 크게 보여 주고, 줄마다 ±0.1초 · 탭으로 시작을 다시 찍는다.
 * 기본은 고른 구간에 걸치는 줄만 보여 준다. 새로 자동 맞추기를 하면 부모가 key 를 바꿔 처음부터 다시 그린다.
 */
export function LyricsEditor({
  episodeId,
  audioUrl,
  lines: saved,
  segment,
  editable,
}: {
  episodeId: number;
  audioUrl: string;
  lines: LyricLine[];
  segment: { start: number; end: number };
  editable: boolean;
}) {
  const [lines, setLines] = useState(saved);
  const [now, setNow] = useState(segment.start);
  const [showAll, setShowAll] = useState(false);
  const [tapIndex, setTapIndex] = useState<number | null>(null);
  const [state, setState] = useState<MusicActionState>({});
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const audioRef = useRef<HTMLAudioElement>(null);

  const inSegment = (line: LyricLine) => line.end > segment.start && line.start < segment.end;
  const visible = lines.map((line, index) => ({ line, index })).filter(({ line }) => showAll || inSegment(line));
  const activeIndex = lines.findIndex(
    (line, i) => now >= line.start && now < (lines[i + 1]?.start ?? line.end) && now < line.end + 1,
  );

  function play(from: number) {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = Math.max(0, from);
    void audio.play();
  }

  function move(index: number, to: number) {
    setLines((current) => moveLineStart(current, index, to));
    setDirty(true);
    setState({});
  }

  function startTapping() {
    const first = visible[0]?.index ?? 0;
    setTapIndex(first);
    play((lines[first]?.start ?? segment.start) - 2);
  }

  function tap() {
    const audio = audioRef.current;
    if (!audio || tapIndex === null) return;
    move(tapIndex, audio.currentTime - TAP_LATENCY);
    const next = visible.find(({ index }) => index > tapIndex)?.index ?? null;
    setTapIndex(next);
    if (next === null) audio.pause();
  }

  async function save() {
    setSaving(true);
    const result = await saveLyricLinesAction({ episodeId, lines });
    setSaving(false);
    setState(result);
    if (result.saved) setDirty(false);
  }

  return (
    <div className="stack">
      <audio
        ref={audioRef}
        src={audioUrl}
        controls
        preload="metadata"
        onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)}
      />
      <div className="lyric-preview" aria-live="polite">
        {activeIndex >= 0 ? lines[activeIndex].text : <span className="muted">♪</span>}
      </div>
      <div className="row nudges">
        <button type="button" className="secondary" onClick={() => play(segment.start)}>
          ▶ 구간 처음부터
        </button>
        {editable ? (
          tapIndex === null ? (
            <button type="button" className="secondary" onClick={startTapping}>
              탭으로 맞추기
            </button>
          ) : (
            <button type="button" className="secondary" onClick={() => setTapIndex(null)}>
              탭 그만
            </button>
          )
        ) : null}
        <label className="inline-check small">
          <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.currentTarget.checked)} />곡 전체 줄
        </label>
      </div>
      {tapIndex !== null ? (
        <button type="button" className="tap-button" onClick={tap}>
          지금! <span className="small">{lines[tapIndex]?.text}</span>
        </button>
      ) : null}
      <ol className="lyric-list">
        {visible.map(({ line, index }) => (
          <li
            key={index}
            className={[
              "lyric-row",
              index === activeIndex ? "lyric-active" : "",
              index === tapIndex ? "lyric-tap" : "",
              inSegment(line) ? "" : "lyric-outside",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            <button type="button" className="link lyric-time" onClick={() => play(line.start - 0.3)} title="이 줄부터 듣기">
              {formatClock(line.start)}
            </button>
            <span className="lyric-text">
              {line.text}
              {line.source === "guessed" ? <span className="badge small">짐작</span> : null}
            </span>
            {editable ? (
              <span className="row lyric-nudge">
                <button
                  type="button"
                  className="secondary"
                  onClick={() => move(index, line.start - 0.1)}
                  aria-label="0.1초 앞으로"
                >
                  −0.1
                </button>
                <button type="button" className="secondary" onClick={() => move(index, line.start + 0.1)} aria-label="0.1초 뒤로">
                  +0.1
                </button>
              </span>
            ) : null}
          </li>
        ))}
      </ol>
      {!visible.length ? (
        <p className="muted small">고른 구간에 가사가 없습니다. 구간을 바꾸거나 &ldquo;곡 전체 줄&rdquo;을 보세요.</p>
      ) : null}
      {editable ? (
        <div className="stack">
          {state.error ? <p className="error small">{state.error}</p> : null}
          {state.saved && !dirty ? <p className="ok small">저장했습니다.</p> : null}
          <button type="button" onClick={save} disabled={!dirty || saving}>
            {saving ? "저장 중…" : dirty ? "시각 저장" : "바뀐 것 없음"}
          </button>
        </div>
      ) : null}
    </div>
  );
}
