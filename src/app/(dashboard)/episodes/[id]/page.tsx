import { ReeditForm } from "./reedit-form";
import { AiReviews } from "@/components/ai-reviews";
import { listReviews } from "@/pipeline/autopilot/store";
import { planTimeline } from "@/pipeline/compose/timeline";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/auto-refresh";
import { StatusBadge } from "@/components/status-badge";
import { WorkflowStepper } from "@/components/workflow-steps";
import { requireSession } from "@/lib/auth";
import { formatDateTime, formatElapsed, kstInputValue } from "@/lib/format";
import { dispatchAvailability } from "@/lib/github";
import { listAssets } from "@/pipeline/assets";
import { attributionText, hasShareAlike } from "@/pipeline/clips/attribution";
import { CLIP_MODEL, canFillScenes, descriptionWithCredits, sceneClips } from "@/pipeline/clips/episode";
import { channelLabel, getChannel } from "@/pipeline/channels";
import { canPick, listPicks, pickCountOk } from "@/pipeline/clips/picks";
import { isSelectable } from "@/pipeline/clips/select";
import { canSwapScenes, sceneSwaps } from "@/pipeline/clips/swap";
import { scenesChanged } from "@/pipeline/composed";
import { episodeCollection, isJobBusy, listAdoptedClips, listClips } from "@/pipeline/clips/store";
import {
  canEditCompose,
  canEditDirection,
  composeSettings,
  composedWith,
  getEpisode,
  latestUpload,
  PINNED_COMMENT_MAX,
  SCHEDULE_MIN_LEAD_MS,
  type Episode,
} from "@/pipeline/episodes";
import { latestScript } from "@/pipeline/scripts";
import { EXAMPLE_NOTE_MAX, getEpisodeExample } from "@/pipeline/examples";
import { ExampleButtons } from "@/components/example-buttons";
import { getSettings } from "@/pipeline/settings";
import { TAIL_SECONDS, hardMaxSeconds, lengthLabel, lengthRules, sceneRangeLabel } from "@/pipeline/script/schema";
import { canReopenScript, canReopenVideo, isBusy, STEP_LABELS, STEP_STATE_LABELS, STEP_TYPICAL_DURATION } from "@/pipeline/status";
import { estimateScenesUsd, sceneUsd, scenesDone, usdLabel, VIDEO_USD_PER_SECOND_LABEL } from "@/pipeline/steps/render";
import { studioUrl, watchUrl } from "@/pipeline/youtube/links";
import { buildUploadText, hasAiScenes } from "@/pipeline/youtube/metadata";
import { isStale, runnableStep } from "@/pipeline/trigger";
import { ROUTE_ICONS, ROUTE_LABELS, workflow, type Stage } from "@/pipeline/workflow";
import { googleCharsThisMonth } from "@/pipeline/steps/voice";
import { listVoiceSamples } from "@/pipeline/voice-samples";
import {
  DEFAULT_VOICE_MODEL,
  GOOGLE_FREE_CHARS,
  isVoiceModel,
  pickVoice,
  VOICE_MODELS,
  VOICES,
  voiceLabel,
} from "@/pipeline/voices";
import { ClipMedia, ClipMeta } from "../../clips/clip-card";
import { AdoptButton, RetryCollectButton } from "../../clips/clip-forms";
import { AutoUpload } from "./auto-upload";
import { DirectionForm } from "./direction-form";
import { PickForm } from "./pick-form";
import { RunStepButton } from "./run-step-button";
import { NarrationPanel } from "./narration-panel";
import { ScenesPanel } from "./scenes-panel";
import { canRedoScenes } from "@/pipeline/scene-redo";
import { UploadKit } from "./upload-kit";
import { MusicEpisode } from "./music-episode";
import { ScriptReview } from "./script-review";
import { PhonePreview } from "./phone-preview";
import { ReviewCard, YoutubeSheets } from "./youtube-sheets";
import { reviewChecks } from "@/pipeline/youtube/review";
import { ReopenScriptButton, ReopenVideoButton } from "./reopen-buttons";

export const dynamic = "force-dynamic";

// 지금 단계에서 사람이 할 일. 단계가 도는 중이거나 실패했으면 그 안내가 대신 나온다.
const NEXT_ACTION: Partial<Record<Stage, string>> = {
  clips: "찾은 소재(영상·사진)에서 장면마다 쓸 것을 고르고 영상 컨셉·목차를 적으세요.",
  script: "대본을 검토하고 승인하거나 반려하세요.",
  voice: "목소리를 골라 내레이션을 만드세요.",
  scenes: "장면을 만들거나 무료 클립으로 채우세요.",
  video: "영상을 합성하고, 휴대폰으로 확인한 뒤 승인하세요.",
  upload: "공개 상태를 골라 유튜브에 올리세요(직접 올려도 됩니다).",
};

export default async function EpisodePage({ params }: PageProps<"/episodes/[id]">) {
  await requireSession();
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const [episode, script, assets, settings, upload, example, aiReviews] = await Promise.all([
    getEpisode(id),
    latestScript(id),
    listAssets(id),
    getSettings(),
    latestUpload(id),
    getEpisodeExample(id),
    listReviews(id),
  ]);
  if (!episode) notFound();
  // 올린 쇼츠를 되돌렸으면 영상 ID 는 비었고, 예전 업로드 기록만 남아 있다.
  const previousUpload = episode.youtubeVideoId ? null : upload;
  const channel = await getChannel(episode.channel);
  if (!channel) notFound();
  // 음악형은 대본·내레이션이 없어 화면이 따로 있다.
  if (episode.route === "music") return <MusicEpisode episode={episode} channel={channel} />;
  const narrationAssets = assets.filter((asset) => asset.kind === "voice");
  const scenes = script ? scenesDone(assets, script.version) : new Map();
  const missingScenes = script ? script.scenes.filter((scene) => !scenes.has(scene.no)) : [];
  const renderEstimate = usdLabel(estimateScenesUsd(missingScenes));
  const finalVideo = assets.find((asset) => asset.kind === "final" && asset.url);
  const spokenSeconds = Number(finalVideo?.meta.seconds) - TAIL_SECONDS;
  const timeline = script?.scenes.length && spokenSeconds > 0 ? planTimeline(script.scenes, spokenSeconds) : null;
  const canFill = Boolean(script) && canFillScenes(episode);
  const clips = await sceneClips(scenes);

  // 편집형(clips 길): 이 에피소드에서 찾은 영상과 장면에 고른 클립.
  const byClips = episode.route === "clips";
  const collection = byClips ? await episodeCollection(episode.id) : null;
  const [found, picks] = collection ? await Promise.all([listClips(collection.id), listPicks(episode.id)]) : [[], []];
  const searching = collection ? isJobBusy(collection.status, collection.updatedAt) : false;
  const adopting = collection ? isJobBusy(collection.adoptStatus, collection.updatedAt) : false;
  const compose = composeSettings(episode, channel);
  const swaps = script && canSwapScenes(episode) ? await sceneSwaps(episode, script.scenes.map((scene) => scene.no)) : null;
  const swapping = [...(swaps?.values() ?? [])].some((swap) => swap.searching || swap.saving);
  const rules = lengthRules(episode.targetSeconds, { speed: compose.narrationSpeed, range: channel.lengthRange });
  const picked = picks.length > 0 && pickCountOk(episode, picks.length);

  const busy = isBusy(episode);
  const stale = isStale(episode);
  // clips 길은 클립을 고르기 전에 대본을, 장면이 다 채워지기 전에 합성을 시작할 수 없다.
  const nextStep = runnableStep(episode);
  const step =
    (byClips && ((nextStep === "script" && !picked) || (nextStep === "compose" && missingScenes.length > 0))) ||
    // 내레이션 없이 합성하면 바로 실패한다. 내레이션을 먼저 만들게 한다(아래 안내).
    (nextStep === "compose" && !narrationAssets.length)
      ? null
      : nextStep;
  const availability = dispatchAvailability();
  const canDispatch = availability.ok;
  // 채널이 여럿이라 올릴 유튜브 채널 ID 가 없으면 자동 업로드를 막는다.
  const uploadBlocked = !canDispatch
    ? availability.reason
    : channel.youtubeChannelId
      ? null
      : "채널 설정에 유튜브 채널 ID 가 없어 올릴 수 없습니다. 채널 → 채널 설정에서 넣으세요.";
  const buttonLabel = step
    ? episode.status === "failed" || stale
      ? `${STEP_LABELS[step]} 다시 시도`
      : step === "compose" && episode.status === "video_review"
        ? "다시 합성 (무료)"
        : `${STEP_LABELS[step]} 시작${step === "compose" ? " (무료)" : ""}`
    : null;

  // 내레이션: 대본 승인 뒤·장면 생성 뒤(또는 내레이션 생성이 실패한 뒤) 만들 수 있다.
  const narrationOpen =
    episode.status === "approved" ||
    episode.status === "rendering" ||
    episode.status === "video_review" ||
    (episode.status === "failed" && episode.step === "voice");
  const showNarration = !!script && (narrationOpen || narrationAssets.length > 0);
  const lastVoiceId = typeof narrationAssets[0]?.meta.voiceId === "string" ? narrationAssets[0].meta.voiceId : null;
  const defaultVoiceModel = [episode.voiceModel, settings.voiceModel].find(isVoiceModel) ?? DEFAULT_VOICE_MODEL;
  const defaultVoiceId = pickVoice(defaultVoiceModel, episode.voiceId, lastVoiceId, channel.voiceId, settings.voice).id;
  const narrationBlocked = !availability.ok
    ? availability.reason
    : busy
      ? "진행 중인 단계가 끝난 뒤에 만들 수 있습니다."
      : !narrationOpen
        ? "대본 승인 뒤, 영상 승인 전까지만 만들 수 있습니다."
        : null;

  const elapsed = busy && episode.stepStartedAt ? formatElapsed(episode.stepStartedAt) : null;

  const flow = workflow(episode, {
    hasNarration: narrationAssets.some((asset) => asset.url),
    scenesLeft: missingScenes.length,
    picked,
    search: searching ? "busy" : collection && collection.status !== "done" ? "failed" : null,
  });
  const previewScenes = script
    ? script.scenes.map((scene) => {
        const asset = scenes.get(scene.no);
        return { scene, url: asset?.url ?? null, video: asset?.kind === "video" };
      })
    : [];
  const narrationUrl = narrationAssets.find((asset) => asset.url)?.url ?? null;
  const adopted = canFill && !byClips ? await listAdoptedClips() : [];
  const showClips = byClips && (flow.current === "clips" || picks.length > 0 || searching);

  // 최종 검수: 완성 영상이 있으면 업로드에 쓰는 값으로 쇼츠 화면·설명·댓글과 확인 목록을 보여 준다.
  const uploadText = script ? buildUploadText(script, clips, hasAiScenes(scenes)) : null;
  const finalSeconds = Number(finalVideo?.meta.seconds ?? 0);
  const review =
    finalVideo?.url && uploadText
      ? {
          text: uploadText,
          seconds: finalSeconds,
          voiceName: String(finalVideo.meta.voiceName ?? "알 수 없음"),
          composedAt: formatDateTime(finalVideo.createdAt),
          dateLabel: monthDay.format(upload?.publishedAt ?? episode.scheduledAt ?? new Date()),
          checks: reviewChecks({
            seconds: finalSeconds,
            // 채널 최대 길이(고정 길이가 그보다 길면 그 길이)
            maxSeconds: hardMaxSeconds(rules),
            text: uploadText,
            clips: clips.length,
            shareAlike: hasShareAlike(clips),
            pinnedComment: episode.pinnedComment,
          }),
        }
      : null;

  // 목소리 칸: 검수 단계에서는 대본 아래(왼쪽 칸)로 내리고, 오른쪽 칸은 설명·댓글 → 확인 → 업로드 순서가 된다.
  const voicePanel = showNarration ? (
    <NarrationPanel
      episodeId={episode.id}
      voices={VOICES.map((voice) => ({
        id: voice.id,
        label: voiceLabel(voice),
        provider: voice.provider,
        name: voice.name,
        detail: `${voice.gender} · ${voice.tone}`,
      }))}
      models={VOICE_MODELS.map((model) => ({ id: model.id, label: model.label, provider: model.provider }))}
      defaultVoiceId={defaultVoiceId}
      defaultModel={defaultVoiceModel}
      narrations={narrationAssets
        .filter((asset) => asset.url)
        .map((asset) => ({
          id: asset.id,
          url: asset.url!,
          voiceName: String(asset.meta.voiceName ?? "알 수 없음"),
          voiceModel: asset.model ?? "",
          credits: asset.credits,
          createdAt: formatDateTime(asset.createdAt),
        }))}
      canRun={narrationBlocked === null}
      editable={narrationOpen}
      // 실행할 수 없는 이유는 화면 위 배너가 이미 알린다.
      blockedReason={availability.ok ? narrationBlocked : null}
      googleUsage={{ used: await googleCharsThisMonth(), limit: GOOGLE_FREE_CHARS }}
      samples={Object.fromEntries([...(await listVoiceSamples())].map(([id, sample]) => [id, sample.url]))}
    />
  ) : (
    <section id="voice" className="ws-card ws-card-muted">
      <h2>목소리</h2>
      <p className="muted small">대본을 승인하면 목소리를 골라 내레이션을 만들 수 있습니다.</p>
    </section>
  );

  return (
    <div className="wide">
      <AutoRefresh active={(busy && !stale) || searching || adopting || swapping} />
      <div className="ws-head">
        <Link href={`/channels/${episode.channel}`} className="back">
          ← {channelLabel(channel)}
        </Link>
        <h1>
          <span className="muted">#{episode.id}</span> {episode.topic}
        </h1>
        <div className="chips">
          <span className="badge">
            {ROUTE_ICONS[episode.route]} {ROUTE_LABELS[episode.route]}
          </span>
          <span className="badge">{lengthLabel(episode.targetSeconds)}</span>
          <span className="badge">장면 {script ? `${script.scenes.length}개` : sceneRangeLabel(rules)}</span>
          <StatusBadge episode={episode} />
        </div>
      </div>

      <WorkflowStepper flow={flow} />

      <div className={`now now-${flow.activity ?? "done"}`}>
        <div className="now-text">
          {busy && !stale && episode.step && episode.stepState ? (
            <>
              <p className="now-title">
                {STEP_LABELS[episode.step]} {STEP_STATE_LABELS[episode.stepState]}
                {elapsed ? <span className="muted small"> · {elapsed} 경과 · 보통 {STEP_TYPICAL_DURATION[episode.step]}</span> : null}
              </p>
              <p className="small">
                {episode.stepState === "pending"
                  ? "GitHub Actions 가 작업을 받기를 기다리는 중입니다(보통 30초 안)."
                  : (episode.stepProgress ?? "작업을 시작했습니다.")}
              </p>
            </>
          ) : flow.current === "clips" && searching ? (
            <p className="now-title">무료 영상 소스에서 소재를 찾는 중입니다(보통 1분 안).</p>
          ) : flow.current === "clips" && flow.activity === "failed" ? (
            <>
              <p className="now-title">소재 찾기가 끝나지 않았습니다. 다시 시도하세요.</p>
              {collection?.error ? <p className="error prewrap small">{collection.error}</p> : null}
            </>
          ) : stale ? (
            <p className="error">응답이 없습니다. Actions 가 멈췄을 수 있습니다. 다시 시도하세요.</p>
          ) : flow.activity === null ? (
            <p className="now-title">🎉 모든 단계가 끝났습니다.</p>
          ) : (
            <p className="now-title">
              {flow.activity === "failed" && episode.step ? `${STEP_LABELS[episode.step]}에 실패했습니다. ` : ""}
              {flow.activity === "failed" ? "다시 시도하세요." : NEXT_ACTION[flow.current]}
            </p>
          )}
          {episode.error ? <p className="error prewrap small">{episode.error}</p> : null}
          {nextStep === "compose" && !narrationAssets.length ? (
            <p className="warn small">
              합성하려면 <a href="#voice">내레이션</a>을 먼저 만드세요.
            </p>
          ) : null}
        </div>
        {/* 업로드는 아래 업로드 칸(공개 상태 고르기)에서 시작한다. */}
        {step && buttonLabel && step !== "upload" ? (
          <div className="now-action">
            <RunStepButton id={episode.id} step={step} label={buttonLabel} disabled={!canDispatch} />
            {step === "render" ? (
              <span className="muted small">
                남은 장면 {missingScenes.length}개 · {renderEstimate}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      <AiReviews reviews={aiReviews} />

      <div className={review ? "workspace workspace-review" : "workspace"}>
        <div className="ws-main">
          {showClips ? (
            <section id="clips" className="ws-card">
              <div className="ws-card-head">
                <h2>소재</h2>
                {collection ? (
                  <Link href={`/clips/${collection.id}`} className="small">
                    찾은 결과 자세히
                  </Link>
                ) : null}
              </div>
              {!collection ? (
                <Empty>소재 찾기 기록이 없습니다.</Empty>
              ) : collection.status !== "done" ? (
                searching ? (
                  <Empty>무료 영상 소스에서 찾는 중입니다…</Empty>
                ) : (
                  <RetryCollectButton id={collection.id} />
                )
              ) : canPick(episode) ? (
                <>
                  <p className="muted small">검색어: {collection.keywords.join(", ")}</p>
                  {collection.shortfall ? <p className="warn small">{collection.shortfall}</p> : null}
                  <PickForm
                    episodeId={episode.id}
                    clips={[...found.filter(isSelectable), ...picks.filter((pick) => !found.some((clip) => clip.id === pick.id))]}
                    picked={picks.map((clip) => clip.id)}
                    minScenes={rules.minScenes}
                    maxScenes={rules.maxScenes}
                    {...splitOutline(episode.outline)}
                    direction={episode.scriptDirection}
                    disabled={!canDispatch}
                  />
                </>
              ) : (
                <>
                  <ol className="scenes">
                    {picks.map((clip, index) => (
                      <li key={clip.id}>
                        <strong className="small">장면 {index + 1}</strong>
                        <ClipMeta clip={clip} />
                        <ClipMedia clip={clip} />
                      </li>
                    ))}
                  </ol>
                  <p className="muted small">대본을 반려하면 클립을 다시 고를 수 있습니다.</p>
                </>
              )}
            </section>
          ) : null}

          {script ? (
            <ScriptReview
              script={script}
              rules={rules}
              reviewing={episode.status === "script_review" && !busy}
              footer={
                <>
                  {canReopenScript(episode) ? (
                    <details className="ws-fold">
                      <summary>대본 다시 고치기</summary>
                      <ReopenScriptButton episodeId={episode.id} uploaded={Boolean(episode.youtubeVideoId)} />
                    </details>
                  ) : null}
                  <ExampleButtons kind="script" sourceId={episode.id} saved={example} noteMax={EXAMPLE_NOTE_MAX} />
                </>
              }
            >
              <Direction episode={episode} editable={canEditDirection(episode)} />
              <div id="scenes">
                <ScenesPanel
                  birdFraming={episode.channel === "saesae"}
                  episodeId={episode.id}
                  scenes={script.scenes}
                  done={scenes}
                  adopted={adopted}
                  canFill={canFill}
                  rendering={episode.step === "render" && busy}
                  timeline={timeline?.scenes ?? null}
                  redo={
                    !byClips && canDispatch && canRedoScenes(episode)
                      ? {
                          afterCompose: episode.status === "video_review",
                          cost: { video: VIDEO_USD_PER_SECOND_LABEL, image: usdLabel(sceneUsd("image")) },
                        }
                      : null
                  }
                  swaps={swaps ? { scenes: swaps, disabledReason: availability.ok ? null : availability.reason } : null}
                />
              </div>
            </ScriptReview>
          ) : (
            <section id="script" className="ws-card">
              <div className="ws-card-head">
                <h2>대본 · 장면</h2>
              </div>
              <Direction episode={episode} editable={canEditDirection(episode)} open />
              <Empty>
                {byClips && !picked ? "소재에서 장면 클립을 고르면 대본을 만듭니다." : "대본을 만들면 장면과 함께 여기에 나옵니다."}
              </Empty>
            </section>
          )}

          {clips.length > 0 && script ? (
            <section className="ws-card">
              <div className="ws-card-head">
                <h2>영상 출처</h2>
                <span className="ws-hint">업로드할 때 설명란 끝에 붙습니다</span>
              </div>
              {hasShareAlike(clips) ? (
                <p className="callout warn-box small">
                  CC BY-SA(동일조건) 소재가 있습니다. 상업적 이용은 되지만, 이 영상도 같은 조건으로 공개해야 한다고 볼 수 있습니다. 장면의
                  “다른 소재로 바꾸기”로 바꾸는 편이 안전합니다.
                </p>
              ) : null}
              <pre className="raw prewrap">{attributionText(clips)}</pre>
              <details className="ws-fold">
                <summary>설명란 미리보기 (출처 포함)</summary>
                <pre className="raw prewrap">{descriptionWithCredits(script.description, clips)}</pre>
              </details>
            </section>
          ) : null}
          {review ? voicePanel : null}
        </div>

        <aside
          className={finalVideo?.url || previewScenes.length ? "ws-preview" : "ws-preview ws-preview-empty"}
          aria-label="미리보기"
        >
          <PhonePreview
            finalUrl={finalVideo?.url ?? null}
            finalCaption={
              finalVideo
                ? `${Number(finalVideo.meta.seconds ?? 0).toFixed(1)}초 · 목소리 ${String(finalVideo.meta.voiceName ?? "알 수 없음")} · ${formatDateTime(finalVideo.createdAt)} 합성`
                : null
            }
            scenes={previewScenes}
            narrationUrl={narrationUrl}
            edit={
              script
                ? {
                    episodeId: episode.id,
                    saved: compose,
                    composed: finalVideo ? composedWith(finalVideo.meta) : null,
                    music: false,
                    lockedReason: canEditCompose(episode)
                      ? null
                      : busy
                        ? "진행 중인 단계가 끝난 뒤에 바꿀 수 있습니다."
                        : "영상을 승인한 뒤입니다. 바꾸려면 “올리기 전 확인”의 “영상 다시 고치기”로 되돌리세요.",
                    canRecompose: step === "compose" && canDispatch,
                  }
                : null
            }
            shorts={review ? { channel: channel.name, emoji: channel.emoji, title: review.text.title } : null}
          />
        </aside>

        {/* 검수 단계에서는 이 칸이 설명·댓글 → 확인 → 업로드가 되고, 좁은 화면에서 대본보다 먼저 나온다(.workspace-review). */}
        <div className="ws-side">
          {review ? (
            <YoutubeSheets
              episodeId={episode.id}
              text={review.text}
              channelName={channel.name}
              channelEmoji={channel.emoji}
              dateLabel={review.dateLabel}
              pinnedComment={episode.pinnedComment}
              commentMax={PINNED_COMMENT_MAX}
              watchHref={episode.youtubeVideoId ? watchUrl(episode.youtubeVideoId) : null}
            />
          ) : null}
          {review ? null : voicePanel}

          {byClips && script && missingScenes.length > 0 && canFill ? (
            <section className="ws-card">
              <h2>클립 저장</h2>
              <p className="small">
                고른 클립을 저장하는 중입니다. 저장이 끝나면 장면에 들어가고 합성할 수 있습니다(남은 장면 {missingScenes.length}개).
              </p>
              {collection?.adoptError && !adopting ? (
                <>
                  <p className="error prewrap small">{collection.adoptError}</p>
                  <p className="small">계속 실패하면 그 장면의 “다른 소재로 바꾸기”로 바꾸세요.</p>
                </>
              ) : null}
              {collection && !adopting ? <AdoptButton id={collection.id} label="클립 저장 다시 시도" disabled={!canDispatch} /> : null}
            </section>
          ) : null}

          {review ? (
            <ReviewCard
              episodeId={episode.id}
              hint={`${review.seconds.toFixed(1)}초 · 목소리 ${review.voiceName} · ${review.composedAt} 합성`}
              checks={review.checks}
              approval={
                episode.status !== "video_review"
                  ? "done"
                  : busy
                    ? "busy"
                    : scenesChanged(finalVideo, script?.scenes ?? [], scenes)
                      ? "stale"
                      : "open"
              }
              reopen={
                canReopenVideo(episode) ? (
                  <ReopenVideoButton
                    episodeId={episode.id}
                    uploaded={Boolean(episode.youtubeVideoId)}
                    hint="배속·자막 크기를 바꿔 다시 합성하거나 장면을 다시 만들 수 있고, 대본까지 고치려면 이어서 대본 칸의 “대본 다시 고치기”를 누르세요."
                  />
                ) : null
              }
            />
          ) : (
            <section id="video" className="ws-card ws-card-muted">
              <h2>완성 영상</h2>
              <p className="muted small">장면과 내레이션이 준비되면 합성합니다(무료).</p>
            </section>
          )}

          <section id="upload" className="ws-card">
            <h2>업로드</h2>
            {!episode.youtubeVideoId && previousUpload?.youtubeUrl ? (
              <p className="muted small">
                되돌리기 전에 올린 영상:{" "}
                <a href={previousUpload.youtubeUrl} target="_blank" rel="noreferrer">
                  유튜브에서 보기
                </a>{" "}
                · 다시 올리면 새 영상으로 올라갑니다.
              </p>
            ) : null}
            {episode.youtubeVideoId ? (
              <div className="stack">
                {upload ? (
                  <p className="small">
                    공개 상태: <strong>{PRIVACY_LABELS[upload.privacy]}</strong>
                    {upload.publishedAt && upload.privacy === "private" && isFuture(upload.publishedAt)
                      ? ` · ${formatDateTime(upload.publishedAt)}에 공개 예약`
                      : ""}
                  </p>
                ) : null}
                <p className="row">
                  <a href={watchUrl(episode.youtubeVideoId)} target="_blank" rel="noreferrer" className="button">
                    유튜브에서 보기
                  </a>
                  <a href={studioUrl(episode.youtubeVideoId)} target="_blank" rel="noreferrer">
                    YouTube Studio
                  </a>
                </p>
              </div>
            ) : null}
            {step === "upload" && finalVideo?.url ? (
              <AutoUpload
                episodeId={episode.id}
                target={channel.youtubeChannelId ? `${channelLabel(channel)} (${channel.youtubeChannelId})` : null}
                minPublishAt={earliestSchedule()}
                retry={episode.status === "failed" || stale}
                disabled={Boolean(uploadBlocked)}
                disabledReason={uploadBlocked}
              />
            ) : null}
            {finalVideo?.url && uploadText && (episode.status === "ready" || episode.status === "uploaded") ? (
              <details className="ws-fold" open={episode.status === "uploaded" && !episode.youtubeVideoId}>
                <summary>직접 올리기 (파일·문구 복사)</summary>
                <UploadKit
                  episodeId={episode.id}
                  downloadUrl={`${finalVideo.url}?download=1`}
                  {...uploadText}
                  canMark={episode.status === "ready" && !busy}
                />
              </details>
            ) : episode.status === "failed" && episode.step === "upload" ? null : !episode.youtubeVideoId ? (
              <p className="muted small">영상을 승인하면 여기서 유튜브에 올립니다.</p>
            ) : null}
            {episode.status === "uploaded" && episode.route === "ai" && script && !busy ? (
              <ReeditForm
                id={id}
                price={sceneUsd("image")}
                videos={script.scenes.flatMap((scene) => {
                  const asset = scenes.get(scene.no);
                  if (asset?.kind !== "video" || asset.model === CLIP_MODEL) return [];
                  const t = timeline?.scenes.find((item) => item.no === scene.no);
                  const time = t ? `${t.start.toFixed(1)}~${(t.start + t.duration).toFixed(1)}초` : "";
                  return [{ no: scene.no, time, narration: scene.narration }];
                })}
              />
            ) : null}
          </section>

          <p className="muted small meta">
            만든 시각 {formatDateTime(episode.createdAt)}
            {episode.runUrl ? (
              <>
                {" · "}
                <a href={episode.runUrl} target="_blank" rel="noreferrer">
                  실행 기록
                </a>
              </>
            ) : null}
          </p>
        </div>
      </div>
    </div>
  );
}

/** 제작 방향·목차. 대본이 있으면 접어 두고, 고칠 수 있으면 고치는 칸을 보여 준다. */
function Direction({ episode, editable, open = false }: { episode: Episode; editable: boolean; open?: boolean }) {
  if (!episode.outline && !episode.scriptDirection && !editable) return null;
  return (
    <details className="ws-fold" open={open}>
      <summary>
        제작 방향·목차 {episode.scriptDirection ? <span className="muted small">{episode.scriptDirection}</span> : null}
      </summary>
      {episode.outline ? <p className="small prewrap">{episode.outline}</p> : null}
      {editable ? (
        <DirectionForm
          episodeId={episode.id}
          direction={episode.scriptDirection}
          note={
            episode.status === "script_review"
              ? "고친 방향은 반려하고 다시 생성할 때 반영됩니다."
              : "다음 대본 생성(다시 시도)부터 반영됩니다."
          }
        />
      ) : episode.scriptDirection ? (
        <p className="small prewrap">{episode.scriptDirection}</p>
      ) : null}
    </details>
  );
}

const PRIVACY_LABELS = { public: "공개", unlisted: "일부 공개", private: "비공개" } as const;

const isFuture = (date: Date) => date.getTime() > Date.now();

/** 한국 시간 "12월 19일". */
const monthDay = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric" });

/** 예약으로 고를 수 있는 가장 이른 시각(한국 시간 datetime-local 값, 분 단위). 제출까지 걸리는 시간을 5분 더 둔다. */
function earliestSchedule(): string {
  return kstInputValue(new Date(Date.now() + SCHEDULE_MIN_LEAD_MS + 5 * 60_000));
}

/** clips 길에서 적은 "컨셉: …" 과 목차를 나눈다(다시 고를 때 채워 두기 위해). */
function splitOutline(outline: string): { concept: string; outline: string } {
  const match = /^컨셉: (.*)(?:\n\n([\s\S]*))?$/.exec(outline);
  return match ? { concept: match[1], outline: match[2] ?? "" } : { concept: "", outline };
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="empty muted">{children}</p>;
}
