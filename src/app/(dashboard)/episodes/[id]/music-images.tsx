import Image from "next/image";
import type { Asset } from "@/pipeline/assets";
import type { Episode } from "@/pipeline/episodes";
import { formatClock } from "@/lib/format";
import type { LyricLine } from "@/pipeline/music/lyrics";
import { canEditImages } from "@/pipeline/music/rules";
import { sceneCount, type ImagePlan } from "@/pipeline/music/scenes";
import { sceneUsd, usdLabel } from "@/pipeline/steps/render";
import { ClearPlanButton, ImagePlanForm, ReopenMusicButton, SceneImageUploader } from "./image-forms";
import { RunStepButton } from "./run-step-button";

// 하박 이미지 탭: 장면 구성(구간을 가사 줄 경계로 2~3 장면) · 장면별 이미지 · 프롬프트 고치기 · 직접 올리기.
// 이미지 만들기(render)는 Gemini 이미지(장당 약 $0.10)를 쓴다. 버튼에 예상 비용을 적고, 누르는 것이 실행 확인이다.

export function MusicImagesPanel({
  episode,
  plan,
  images,
  lines,
  segmentSeconds,
  canDispatch,
  dispatchReason,
}: {
  episode: Episode;
  plan: ImagePlan | null;
  /** 지금 구성의 장면 번호 → 이미지 */
  images: Map<number, Asset>;
  lines: LyricLine[];
  segmentSeconds: number;
  canDispatch: boolean;
  dispatchReason: string | null;
}) {
  if (episode.status === "queued") {
    return <p className="empty muted">가사 탭에서 가사를 확정하면 곡에 맞는 이미지를 만듭니다.</p>;
  }
  const editable = canEditImages(episode);
  const missing = plan ? plan.scenes.filter((scene) => !images.has(scene.no)).length : sceneCount(segmentSeconds);
  const cost = usdLabel(sceneUsd("image") * missing);
  const runLabel = plan
    ? `남은 이미지 ${missing}장 만들기 (${cost})`
    : `이미지 만들기 (${missing}장 · ${cost} + 프롬프트 Claude $0.01 미만)`;

  return (
    <>
      {editable && missing > 0 ? (
        <section className="stack">
          {!plan ? (
            <p className="muted small">
              {segmentSeconds}초 구간을 가사 줄이 시작하는 곳에서 {missing}장면으로 나누고, 곡 제목·컨셉·가사로 장면마다 이미지
              프롬프트를 써서 Gemini 로 만듭니다. 만든 뒤 프롬프트를 고쳐 다시 만들거나 직접 올린 이미지로 바꿀 수 있습니다.
            </p>
          ) : null}
          <RunStepButton id={episode.id} step="render" label={runLabel} disabled={!canDispatch} />
          {!canDispatch && dispatchReason ? <p className="warn small">{dispatchReason}</p> : null}
        </section>
      ) : null}

      {plan ? (
        <>
          <section className="stack">
            <h2>장면</h2>
            <ol className="music-scenes">
              {plan.scenes.map((scene) => {
                const image = images.get(scene.no);
                const sung = lines.filter((line) => line.end > scene.start && line.start < scene.end).map((line) => line.text);
                return (
                  <li key={scene.no} className="stack">
                    <p className="small">
                      <strong>{scene.no}번</strong> · {formatClock(scene.start)}~{formatClock(scene.end)}
                      {image
                        ? image.meta.uploaded
                          ? " · 직접 올림"
                          : ` · ${typeof image.meta.costUsd === "number" ? `약 $${image.meta.costUsd.toFixed(2)}` : `${image.credits}크레딧`}`
                        : " · 아직 없음"}
                    </p>
                    {image?.url ? (
                      <Image
                        className="scene-media"
                        src={image.url}
                        alt={`${scene.no}번 장면`}
                        width={720}
                        height={1280}
                        unoptimized
                      />
                    ) : (
                      <p className="empty muted small">이미지 없음</p>
                    )}
                    {sung.length ? (
                      <p className="muted small prewrap">{sung.join("\n")}</p>
                    ) : (
                      <p className="muted small">(간주)</p>
                    )}
                    {editable ? <SceneImageUploader episodeId={episode.id} sceneNo={scene.no} /> : null}
                  </li>
                );
              })}
            </ol>
          </section>
          {editable ? (
            <section className="stack">
              <h2>프롬프트</h2>
              <ImagePlanForm
                key={plan.version}
                episodeId={episode.id}
                style={plan.style}
                scenes={plan.scenes.map((scene) => ({ no: scene.no, prompt: scene.prompt, hasImage: images.has(scene.no) }))}
              />
              <ClearPlanButton episodeId={episode.id} />
            </section>
          ) : null}
        </>
      ) : null}

      {editable ? (
        <section className="stack">
          <ReopenMusicButton episodeId={episode.id} />
        </section>
      ) : null}
    </>
  );
}
