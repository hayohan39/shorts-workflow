import { BirdFraming } from "./bird-framing";
import { isFocus } from "@/pipeline/clips/focus";
import Link from "next/link";
import type { Asset } from "@/pipeline/assets";
import { CLIP_MODEL } from "@/pipeline/clips/episode";
import { clipSegment } from "@/pipeline/clips/select";
import type { StoredClip } from "@/pipeline/clips/store";
import { SOURCE_LABELS } from "@/pipeline/clips/types";
import type { TimelineScene } from "@/pipeline/compose/timeline";
import type { Scene } from "@/pipeline/script/schema";
import { ClipMedia } from "../../clips/clip-card";
import { FillSceneButton, RemoveSceneClipButton } from "../../clips/clip-forms";
import { SCENE_PROMPT_MAX } from "@/pipeline/scene-redo";
import type { SceneSwap } from "@/pipeline/clips/swap";
import { SceneRedoForm } from "./scene-redo-form";
import { SceneResetPanel, SceneSwapPanel } from "./scene-swap";

/**
 * 대본의 장면 목록 하나로 대본(내레이션)과 결과(AI 영상·이미지 또는 무료 클립)를 함께 본다.
 * 장면마다 작은 세로 썸네일 · 구간 · 내레이션, 펼치면 프롬프트·다시 만들기·무료 클립으로 채우기·구도 조정.
 * 아직 없는 장면은 빈 썸네일("만들기 전", 만드는 중이면 "만드는 중")로 보인다.
 */
export function ScenesPanel({
  episodeId,
  birdFraming,
  scenes,
  done,
  adopted = [],
  canFill = false,
  rendering = false,
  timeline = null,
  redo = null,
  swaps = null,
}: {
  episodeId: number;
  birdFraming?: boolean;
  scenes: Scene[];
  done: Map<number, Asset>;
  adopted?: StoredClip[];
  canFill?: boolean;
  /** 장면을 만드는 중이면 빈 장면을 "만드는 중" 으로 보인다. */
  rendering?: boolean;
  /** 완성 영상 기준 장면 구간(있으면 "0.0~5.8초" 로 보인다). */
  timeline?: TimelineScene[] | null;
  /** 장면 하나 다시 만들기(생성형, 장면을 만든 뒤). afterCompose: 합성한 영상이 있어 다시 합성해야 한다. cost: 종류별 예상 비용. */
  redo?: { afterCompose: boolean; cost: { video: string; image: string } } | null;
  /** 장면 소재 바꾸기(편집형). 주면 채택한 클립 목록 대신 이걸 보여 준다. */
  swaps?: { scenes: Map<number, SceneSwap>; disabledReason: string | null } | null;
}) {
  const fillFromLibrary = canFill && !swaps;
  return (
    <>
      {swaps ? <SceneResetPanel episodeId={episodeId} swaps={swaps.scenes} disabledReason={swaps.disabledReason} /> : null}
      <ol className="scene-list">
        {scenes.map((scene) => {
          const asset = done.get(scene.no);
          const isClip = asset?.model === CLIP_MODEL;
          const label = isClip ? (asset.kind === "image" ? "무료 사진" : "무료 클립") : scene.kind === "video" ? "AI 영상" : "AI 이미지";
          const span = timeline?.find((item) => item.no === scene.no);
          const prompt = typeof asset?.meta.prompt === "string" ? asset.meta.prompt : scene.prompt;
          return (
            <li key={scene.no} className="scene-row">
              <SceneThumb asset={asset} busy={rendering && !asset} label={label} />
              <div className="scene-body">
                <div className="scene-meta">
                  <strong>{scene.no}</strong>
                  {span ? ` · ${span.start.toFixed(1)}~${(span.start + span.duration).toFixed(1)}초` : ""}
                  {asset ? costText(asset) : ""}
                  {isClip && asset.meta.title ? ` · ${String(asset.meta.title)}` : ""}
                  {scene.realistic_person ? " · 실사풍 인물" : ""}
                  {asset ? characterLabel(asset.meta) : ""}
                </div>
                <p className="scene-text">{scene.narration}</p>
                {birdFraming && isClip && asset.kind === "image" && !isFocus(asset.meta.birdFocus) && !asset.meta.framing ? (
                  <p className="warn small">새 위치를 자동으로 잡지 못해 사진 전체를 씁니다. 새가 작으면 구도 조정에서 맞추세요.</p>
                ) : null}
                {swaps?.scenes.has(scene.no) ? (
                  <SceneSwapPanel
                    episodeId={episodeId}
                    sceneNo={scene.no}
                    swap={swaps.scenes.get(scene.no)!}
                    disabledReason={swaps.disabledReason}
                  />
                ) : null}
                <details className="scene-more">
                  <summary>
                    {redo && asset && !isClip ? "프롬프트 · 다시 만들기" : fillFromLibrary ? "프롬프트 · 클립으로 채우기" : "프롬프트"}
                  </summary>
                  {redo && asset && !isClip ? (
                    <SceneRedoForm
                      episodeId={episodeId}
                      sceneNo={scene.no}
                      prompt={prompt}
                      cost={redo.cost[asset.kind === "video" ? "video" : "image"]}
                      maxLength={SCENE_PROMPT_MAX}
                      afterCompose={redo.afterCompose}
                    />
                  ) : (
                    <p className="small prewrap muted">{prompt}</p>
                  )}
                  {fillFromLibrary && isClip ? <RemoveSceneClipButton id={episodeId} asset={asset.id} /> : null}
                  {fillFromLibrary && adopted.length > 0 ? (
                    <div className="stack">
                      <strong className="small">채택한 무료 클립으로 {asset ? "바꾸기" : "채우기"}</strong>
                      <ul className="scenes">
                        {adopted.map((clip) => (
                          <li key={clip.id}>
                            <div className="small">
                              {clip.title}
                              <span className="muted">
                                {" "}
                                ·{" "}
                                {clip.media === "image"
                                  ? "사진"
                                  : clip.durationSec === null
                                    ? ""
                                    : `${clipSegment(clip.durationSec).length}초`}{" "}
                                · {SOURCE_LABELS[clip.source]} · {clip.license.name}
                              </span>
                            </div>
                            <ClipMedia clip={clip} />
                            <FillSceneButton id={episodeId} scene={scene.no} clip={clip.id} />
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </details>
                {birdFraming && isClip && asset?.url ? (
                  <details className="scene-more">
                    <summary>구도 조정</summary>
                    <BirdFraming
                      key={asset.id}
                      episodeId={episodeId}
                      assetId={asset.id}
                      url={asset.url}
                      video={asset.kind === "video"}
                      editable={canFill}
                      automatic={isFocus(asset.meta.birdFocus) ? asset.meta.birdFocus : undefined}
                      saved={asset.meta.framing === "whole" || isFocus(asset.meta.framing) ? asset.meta.framing : "auto"}
                    />
                  </details>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
      {fillFromLibrary && adopted.length === 0 ? (
        <p className="muted small">
          장면을 무료 클립으로 채우려면 <Link href="/clips">클립 보관함</Link>에서 먼저 채택하세요(그 장면은 비용 없이 건너뜁니다).
        </p>
      ) : null}
    </>
  );
}

/** 작은 세로 썸네일. 영상은 첫 화면, 이미지는 배경으로 꽉 채운다(검토용 원본을 그대로, 최적화 비용 없음). */
export function SceneThumb({ asset, busy, label }: { asset: Asset | undefined; busy: boolean; label: string }) {
  if (!asset?.url) {
    return (
      <span className={busy ? "scene-thumb scene-thumb-empty scene-thumb-busy" : "scene-thumb scene-thumb-empty"}>
        <span className="scene-kind">{busy ? "만드는 중" : "만들기 전"}</span>
      </span>
    );
  }
  return (
    <a className="scene-thumb" href={asset.url} target="_blank" rel="noreferrer" aria-label={`${label} 원본 보기`}>
      {asset.kind === "video" ? (
        <video src={`${asset.url}#t=0.1`} muted playsInline preload="metadata" />
      ) : (
        <span className="scene-thumb-image" style={{ backgroundImage: `url("${asset.url}")` }} />
      )}
      <span className="scene-kind">{label}</span>
    </a>
  );
}

/** 장면 비용 표시: Gemini 는 예상 달러, 예전(ManyMotions) 장면은 기록된 크레딧, 무료 클립은 "무료". */
function costText(asset: Asset): string {
  return typeof asset.meta.costUsd === "number"
    ? ` · 약 $${asset.meta.costUsd.toFixed(2)}`
    : asset.credits
      ? ` · ${asset.credits}크레딧`
      : " · 무료";
}

/** 캐릭터 참고 이미지·표현 지침을 넣어 만든 장면이면 표시한다(지침이 실제로 들어갔는지 확인용). */
export function characterLabel(meta: Record<string, unknown>): string {
  if (meta.character !== true) return "";
  return typeof meta.characterNotes === "string" ? " · 캐릭터 참고·표현 지침" : " · 캐릭터 참고";
}
