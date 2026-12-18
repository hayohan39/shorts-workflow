"use client";

import { useActionState } from "react";
import { approveVideoAction, type SimpleState } from "../../actions";

/**
 * 합성된 영상. 검토 중이면 승인 버튼을 함께 보여 준다(다시 합성 버튼은 진행 영역에 있다).
 * showVideo=false 면 영상은 작업실 가운데 휴대폰 미리보기가 보여 주고 여기에는 정보와 승인만 둔다.
 */
export function VideoReview({
  episodeId,
  url,
  caption,
  reviewing,
  note = "휴대폰에서 자막·고지·음량을 확인하고 승인하세요. 제목·설명·태그는 대본 탭에서 확인합니다.",
  showVideo = true,
}: {
  episodeId: number;
  url: string;
  caption: string;
  reviewing: boolean;
  /** 승인 버튼 위 안내 */
  note?: string;
  showVideo?: boolean;
}) {
  const [state, approve, approving] = useActionState<SimpleState, FormData>(approveVideoAction, {});
  return (
    <section id={showVideo ? undefined : "video"} className={showVideo ? undefined : "ws-card"}>
      <h2>완성 영상</h2>
      {showVideo ? <video className="final-video" controls playsInline preload="metadata" src={url} /> : null}
      <p className="muted small">{caption}</p>
      {reviewing ? (
        <form action={approve} className="stack">
          <input type="hidden" name="id" value={episodeId} />
          {note ? <p className="small">{note}</p> : null}
          <button type="submit" disabled={approving}>
            {approving ? "승인 중…" : "영상 승인"}
          </button>
          {state.error ? <p className="error">{state.error}</p> : null}
        </form>
      ) : null}
    </section>
  );
}
