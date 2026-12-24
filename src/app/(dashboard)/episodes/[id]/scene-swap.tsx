import type { SceneSwap } from "@/pipeline/clips/swap";
import { SOURCE_LABELS } from "@/pipeline/clips/types";
import { ClipMedia, durationLabel } from "../../clips/clip-card";
import { ResetScenesButton, SceneSearchForm, SwapSceneButton } from "../../clips/clip-forms";

/** 대본은 두고 모든 장면의 소재를 새로 찾기. 찾는 동안에는 장면별 진행을 보인다. */
export function SceneResetPanel({
  episodeId,
  swaps,
  disabledReason,
}: {
  episodeId: number;
  swaps: Map<number, SceneSwap>;
  disabledReason: string | null;
}) {
  const busy = [...swaps].filter(([, swap]) => swap.searching || swap.saving).map(([no]) => no);
  if (busy.length === swaps.size && [...swaps.values()].every((swap) => swap.saving))
    return <p className="callout small">모든 장면의 소재를 새로 찾는 중입니다(보통 5~15분). 찾는 대로 장면마다 바뀝니다.</p>;
  return (
    <details className="ws-fold">
      <summary>모든 장면 소재 새로 찾기</summary>
      <div className="stack">
        <p className="muted small">
          주제와 대본은 그대로 두고, 장면마다 내레이션에 나오는 새를 다시 찾습니다. Claude 가 사진을 직접 보고 맞는 것을 골라 넣습니다. 지금 쓰는
          소재와 다른 쇼츠에서 쓴 소재는 빼고 찾으며, 맞는 것을 못 찾은 장면은 지금 소재를 그대로 둡니다. 쇼츠 한 편에 약 $0.01 안쪽입니다.
        </p>
        {busy.length ? <p className="muted small">장면 {busy.join("·")}의 소재를 찾거나 저장하는 중입니다. 끝난 뒤에 누르세요.</p> : null}
        {disabledReason ? <p className="muted small">{disabledReason}</p> : null}
        <ResetScenesButton id={episodeId} disabled={Boolean(disabledReason) || busy.length > 0} />
      </div>
    </details>
  );
}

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
  const { waiting } = swap;
  // 모든 장면 새로 찾기는 위 안내로 충분하다. 장면마다 후보를 펼치면 화면이 너무 길다.
  const resetting = searching && saving;
  return (
    <>
      {waiting ? (
        <div className="stack">
          <ClipMedia clip={waiting} className="pick-media" />
          <p className="ok small">대본을 승인하면 “{waiting.title}”(으)로 들어갑니다.</p>
        </div>
      ) : null}
      <details className="scene-more" open={!resetting && (searching || saving || Boolean(failure) || swap.unsaved)}>
        <summary>다른 소재로 바꾸기</summary>
        <div className="stack">
          {swap.unsaved && !saving ? (
            <p className="warn small">이 장면의 소재를 저장하지 못했습니다. 다른 소재로 바꾸세요.</p>
          ) : null}
          {resetting ? <p className="callout small">내레이션에 맞는 새를 새로 찾는 중입니다.</p> : null}
          {saving && !resetting ? <p className="callout small">고른 소재를 저장하는 중입니다(보통 1~2분). 끝나면 바로 바뀝니다.</p> : null}
          {searching && !resetting ? <p className="callout small">무료 소스에서 “{collection?.topic}”을(를) 찾는 중입니다(보통 1분 안).</p> : null}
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
    </>
  );
}
