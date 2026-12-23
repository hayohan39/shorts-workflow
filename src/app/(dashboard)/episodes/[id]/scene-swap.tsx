import type { SceneSwap } from "@/pipeline/clips/swap";
import { SOURCE_LABELS } from "@/pipeline/clips/types";
import { ClipMedia, durationLabel } from "../../clips/clip-card";
import { SceneSearchForm, SwapSceneButton } from "../../clips/clip-forms";

/** 편집형 장면 하나의 소재 바꾸기: 후보에서 고르거나 검색어로 새로 찾는다(무료). */
export function SceneSwapPanel({
  episodeId,
  sceneNo,
  swap,
  disabledReason,
}: {
  episodeId: number;
  sceneNo: number;
  swap: SceneSwap;
  /** 지금 실행할 수 없는 이유(실행 꺼짐 등). null 이면 바꿀 수 있다 */
  disabledReason: string | null;
}) {
  const { collection, searching, saving, candidates } = swap;
  const failure = searching || saving ? null : (collection?.error ?? collection?.adoptError ?? null);
  const disabled = Boolean(disabledReason) || searching || saving;
  return (
    <details className="scene-more" open={searching || saving || Boolean(failure) || swap.unsaved}>
      <summary>다른 소재로 바꾸기</summary>
      <div className="stack">
        {swap.unsaved && !saving ? (
          <p className="warn small">이 장면의 소재를 저장하지 못했습니다. 다른 소재로 바꾸세요.</p>
        ) : null}
        {swap.waiting ? <p className="ok small">대본을 승인하면 “{swap.waiting.title}”(으)로 들어갑니다.</p> : null}
        {saving ? <p className="callout small">고른 소재를 저장하는 중입니다(보통 1~2분). 끝나면 바로 바뀝니다.</p> : null}
        {searching ? <p className="callout small">무료 소스에서 “{collection?.topic}”을(를) 찾는 중입니다(보통 1분 안).</p> : null}
        {failure ? <p className="error prewrap small">{failure}</p> : null}
        <SceneSearchForm key={swap.keyword} id={episodeId} scene={sceneNo} keyword={swap.keyword} disabled={disabled} />
        <p className="muted small">
          영어로 적으면 그대로 찾습니다(예: king penguin face). 대본은 바뀌지 않으니, 다른 새로 바꾸면 내레이션과 맞는지 보세요.
        </p>
        {disabledReason ? <p className="muted small">{disabledReason}</p> : null}
        {!searching && collection?.shortfall ? <p className="warn small">{collection.shortfall}</p> : null}
        {candidates.length ? (
          <ul className="pick-grid">
            {candidates.map((clip) => (
              <li key={clip.id} className="pick-card">
                <ClipMedia clip={clip} className="pick-media" />
                <a href={clip.pageUrl} target="_blank" rel="noreferrer" className="pick-name small">
                  {clip.title}
                </a>
                <span className="muted pick-info">
                  {durationLabel(clip)} {clip.width}×{clip.height} · {SOURCE_LABELS[clip.source]}
                </span>
                <SwapSceneButton id={episodeId} scene={sceneNo} clip={clip.id} disabled={disabled} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted small">바로 쓸 후보가 없습니다. 검색어로 새로 찾아 보세요.</p>
        )}
      </div>
    </details>
  );
}
