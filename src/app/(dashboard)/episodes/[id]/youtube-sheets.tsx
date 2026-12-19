import type { UploadText } from "@/pipeline/youtube/metadata";
import { PinnedCommentForm } from "./review-forms";

/**
 * 최종 검수: 유튜브 쇼츠의 "설명" 창과 "댓글" 창을 같은 모양으로 미리 본다.
 * 설명·태그·AI 표시는 업로드에 쓰는 값(buildUploadText) 그대로다. 댓글은 업로드 뒤 직접 달아 고정할 초안이다.
 */
export function YoutubeSheets({
  episodeId,
  text,
  channelName,
  channelEmoji,
  dateLabel,
  pinnedComment,
  commentMax,
  watchHref,
}: {
  episodeId: number;
  text: UploadText;
  channelName: string;
  channelEmoji: string | null;
  /** 올라갈(올라간) 날짜 */
  dateLabel: string;
  pinnedComment: string;
  commentMax: number;
  /** 올린 영상 주소(올렸으면 댓글을 달러 가는 링크) */
  watchHref: string | null;
}) {
  return (
    <section className="ws-card yt-sheets" aria-label="유튜브에 보이는 모습">
      <div className="ws-card-head">
        <div>
          <h2>유튜브에 보이는 모습</h2>
          <p className="ws-hint">쇼츠 화면에서 제목을 누르면 나오는 설명 창과 댓글 창입니다</p>
        </div>
      </div>
      <div className="yt-grid">
        <div id="yt-description" className="yt-sheet">
          <div className="yt-sheet-head">설명</div>
          <div className="yt-sheet-body">
            <p className="yt-title">{text.title}</p>
            <div className="yt-stats">
              <div>
                <b>0</b>
                <span>좋아요</span>
              </div>
              <div>
                <b>0</b>
                <span>조회수</span>
              </div>
              <div>
                <b>{dateLabel}</b>
                <span>올린 날</span>
              </div>
            </div>
            <p className="yt-desc">
              <Linkified text={text.description} />
            </p>
            {text.synthetic ? (
              <div className="yt-ai">
                <span aria-hidden>ⓘ</span>
                <div>
                  <b>변경되거나 합성된 콘텐츠</b>
                  <small>AI 로 만든 장면이 있어 이 표시를 켜고 올립니다.</small>
                </div>
              </div>
            ) : null}
            {text.tags.length ? (
              <p className="yt-tags">
                <span>검색 태그(화면엔 안 보임)</span> {text.tags.join(", ")}
              </p>
            ) : null}
          </div>
        </div>

        <div id="yt-comments" className="yt-sheet">
          <div className="yt-sheet-head">
            댓글 <span className="muted small">고정 댓글 초안</span>
          </div>
          <div className="yt-sheet-body">
            {pinnedComment ? (
              <div className="yt-comment">
                <span className="yt-avatar" aria-hidden>
                  {channelEmoji ?? channelName.slice(0, 1)}
                </span>
                <div>
                  <div className="yt-pin">📌 {channelName} 님이 고정함</div>
                  <div className="yt-author">
                    <b>@{channelName}</b> · 방금
                  </div>
                  <p className="yt-comment-text">{pinnedComment}</p>
                </div>
              </div>
            ) : (
              <p className="muted small">
                아직 고정 댓글이 없습니다. 질문이나 다음 편 예고를 한 줄 남기면 댓글이 늘어납니다.
              </p>
            )}
            <PinnedCommentForm episodeId={episodeId} comment={pinnedComment} max={commentMax} watchHref={watchHref} />
          </div>
        </div>
      </div>
    </section>
  );
}

/** 설명 속 해시태그와 주소를 유튜브처럼 파란 글씨로. */
function Linkified({ text }: { text: string }) {
  const parts = text.split(/(#[^\s#]+|https?:\/\/\S+)/g);
  return (
    <>
      {parts.map((part, i) =>
        part.startsWith("#") || part.startsWith("http") ? (
          <span key={i} className="yt-link">
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </>
  );
}
