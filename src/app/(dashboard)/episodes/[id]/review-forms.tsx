"use client";

import { useActionState, useState } from "react";
import { CopyButton } from "@/components/copy-button";
import { approveVideoAction, setPinnedCommentAction, type SimpleState } from "../../actions";

/** 고정 댓글 초안: 고쳐서 저장, 복사. 올린 뒤에는 영상으로 가서 직접 달고 ⋮ → 고정. */
export function PinnedCommentForm({
  episodeId,
  comment,
  max,
  watchHref,
}: {
  episodeId: number;
  comment: string;
  max: number;
  watchHref: string | null;
}) {
  const [state, action, pending] = useActionState<SimpleState, FormData>(setPinnedCommentAction, {});
  const [text, setText] = useState(comment);
  const changed = text.trim() !== comment;
  return (
    <form action={action} className="stack yt-comment-form">
      <input type="hidden" name="id" value={episodeId} />
      <label className="sr-only" htmlFor={`pinned-${episodeId}`}>
        고정 댓글 초안
      </label>
      <textarea
        id={`pinned-${episodeId}`}
        name="comment"
        rows={2}
        maxLength={max}
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder="예: 여러분은 어떻게 쓰세요? 다음 편은 ○○를 알려 드릴게요!"
      />
      <div className="row">
        <button type="submit" className="secondary" disabled={!changed || pending}>
          {pending ? "저장 중…" : "초안 저장"}
        </button>
        {comment ? <CopyButton text={comment} label="복사" /> : null}
        {watchHref && comment ? (
          <a href={watchHref} target="_blank" rel="noreferrer" className="small">
            영상에서 댓글 달기 ↗
          </a>
        ) : null}
      </div>
      {state.error ? <p className="error small">{state.error}</p> : null}
      <p className="muted small">자동으로 달지 않습니다. 올린 뒤 복사해서 직접 달고 ⋮ → 고정을 누르세요.</p>
    </form>
  );
}

/** 영상 승인: "끝까지 봤어요"를 체크해야 누를 수 있다. */
export function ApproveVideoForm({ episodeId }: { episodeId: number }) {
  const [state, approve, approving] = useActionState<SimpleState, FormData>(approveVideoAction, {});
  const [watched, setWatched] = useState(false);
  return (
    <form action={approve} className="stack">
      <input type="hidden" name="id" value={episodeId} />
      <label className="check-confirm">
        <input type="checkbox" checked={watched} onChange={(event) => setWatched(event.target.checked)} />
        <span>쇼츠 화면에서 소리를 켜고 끝까지 봤어요</span>
      </label>
      <button type="submit" disabled={!watched || approving}>
        {approving ? "승인 중…" : "영상 승인"}
      </button>
      {state.error ? <p className="error small">{state.error}</p> : null}
    </form>
  );
}
