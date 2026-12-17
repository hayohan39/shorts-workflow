import { BirdFraming } from "./bird-framing";
import { isFocus } from "@/pipeline/clips/focus";
import Image from "next/image";
import Link from "next/link";
import type { Asset } from "@/pipeline/assets";
import { CLIP_MODEL } from "@/pipeline/clips/episode";
import { clipSegment } from "@/pipeline/clips/select";
import type { StoredClip } from "@/pipeline/clips/store";
import { SOURCE_LABELS } from "@/pipeline/clips/types";
import type { Scene } from "@/pipeline/script/schema";
import { ClipMedia } from "../../clips/clip-card";
import { FillSceneButton, RemoveSceneClipButton } from "../../clips/clip-forms";
import { SCENE_PROMPT_MAX } from "@/pipeline/scene-redo";
import { SceneRedoForm } from "./scene-redo-form";

/**
 * 장면별 결과(AI 영상·이미지 또는 무료 클립). 아직 없는 장면은 "생성 전" 으로 보인다.
 * 바꿀 수 있을 때(canFill)는 장면마다 채택한 무료 클립으로 채울 수 있다(무료).
 */
export function ScenesPanel({
  episodeId,
  birdFraming,
  scenes,
  done,
  adopted,
  canFill,
  redo = null,
}: {
  episodeId: number;
  birdFraming?: boolean;
  scenes: Scene[];
  done: Map<number, Asset>;
  adopted: StoredClip[];
  canFill: boolean;
  /** 장면 하나 다시 만들기(생성형, 장면을 만든 뒤). afterCompose: 합성한 영상이 있어 다시 합성해야 한다. cost: 종류별 예상 비용. */
  redo?: { afterCompose: boolean; cost: { video: string; image: string } } | null;
}) {
  return (
    <section>
      <h2>장면</h2>
      {canFill ? (
        <p className="muted small">
          장면을 <Link href="/clips">클립 보관함</Link>에서 채택한 무료 클립으로 채우면 그 장면은 비용 없이 건너뜁니다. 이미
          합성했으면 다시 합성하세요.
        </p>
      ) : null}
      <ol className="scenes">
        {scenes.map((scene) => {
          const asset = done.get(scene.no);
          const isClip = asset?.model === CLIP_MODEL;
          const label = isClip ? "무료 클립" : scene.kind === "video" ? "AI 영상" : "AI 이미지";
          return (
            <li key={scene.no}>
              <div className="small muted">
                {scene.no}번 · {label} · {scene.seconds}초{asset ? costText(asset) : " · 생성 전"}
                {isClip ? ` · ${String(asset.meta.title ?? "")}` : ""}
              </div>
              {asset?.url ? (
                birdFraming && isClip ? (
                  <BirdFraming key={asset.id} episodeId={episodeId} assetId={asset.id} url={asset.url}
                    video={asset.kind === "video"} editable={canFill}
                    automatic={isFocus(asset.meta.birdFocus) ? asset.meta.birdFocus : undefined}
                    saved={asset.meta.framing === "whole" || isFocus(asset.meta.framing) ? asset.meta.framing : "auto"} />
                ) : asset.kind === "video" ? (
                  <video className="scene-media" controls playsInline preload="metadata" src={asset.url} />
                ) : (
                  // 검토용이라 Blob 의 원본을 그대로 보여 준다(이미지 최적화 비용 없음).
                  <Image
                    className="scene-media"
                    src={asset.url}
                    alt={`${scene.no}번 장면`}
                    width={720}
                    height={1280}
                    unoptimized
                  />
                )
              ) : null}
              <p className="line">{scene.narration}</p>
              {redo && asset && !isClip ? (
                <SceneRedoForm
                  episodeId={episodeId}
                  sceneNo={scene.no}
                  prompt={typeof asset.meta.prompt === "string" ? asset.meta.prompt : scene.prompt}
                  cost={redo.cost[asset.kind === "video" ? "video" : "image"]}
                  maxLength={SCENE_PROMPT_MAX}
                  afterCompose={redo.afterCompose}
                />
              ) : null}
              {canFill && isClip ? <RemoveSceneClipButton id={episodeId} asset={asset.id} /> : null}
              {canFill && adopted.length > 0 ? (
                <details>
                  <summary>무료 클립으로 {asset ? "바꾸기" : "채우기"}</summary>
                  <ul className="scenes">
                    {adopted.map((clip) => (
                      <li key={clip.id}>
                        <div className="small">
                          {clip.title}
                          <span className="muted">
                            {" "}
                            · {clip.media === "image" ? "사진" : clip.durationSec === null ? "" : `${clipSegment(clip.durationSec).length}초`} ·{" "}
                            {SOURCE_LABELS[clip.source]} · {clip.license.name}
                          </span>
                        </div>
                        <ClipMedia clip={clip} />
                        <FillSceneButton id={episodeId} scene={scene.no} clip={clip.id} />
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </li>
          );
        })}
      </ol>
      {canFill && adopted.length === 0 ? (
        <p className="muted small">
          채택한 무료 클립이 없습니다. <Link href="/clips">클립 보관함</Link>에서 채택하면 여기서 장면에 넣을 수 있습니다.
        </p>
      ) : null}
    </section>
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
