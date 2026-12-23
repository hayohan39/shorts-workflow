import Link from "next/link";
import { AutoRefresh } from "@/components/auto-refresh";
import { StatusBadge } from "@/components/status-badge";
import { WorkflowStepper } from "@/components/workflow-steps";
import { formatClock, formatDateTime, formatElapsed, kstInputValue } from "@/lib/format";
import { dispatchAvailability } from "@/lib/github";
import { channelLabel, type Channel } from "@/pipeline/channels";
import {
  canEditCompose,
  canEditDirection,
  composeSettings,
  composedWith,
  latestUpload,
  PINNED_COMMENT_MAX,
  SCHEDULE_MIN_LEAD_MS,
  type Episode,
} from "@/pipeline/episodes";
import { canReopenVideo, isBusy, STEP_LABELS, STEP_STATE_LABELS, STEP_TYPICAL_DURATION } from "@/pipeline/status";
import { isStale, runnableStep } from "@/pipeline/trigger";
import { listAssets } from "@/pipeline/assets";
import { canEditMusic, MUSIC_MAX_SECONDS, musicSegment } from "@/pipeline/music/rules";
import { sceneCount, sceneImages } from "@/pipeline/music/scenes";
import { getMusicTrack } from "@/pipeline/music/track";
import { sceneUsd, usdLabel } from "@/pipeline/steps/render";
import { musicUploadFields, musicUploadText } from "@/pipeline/music/upload";
import { studioUrl, watchUrl } from "@/pipeline/youtube/links";
import { reviewChecks } from "@/pipeline/youtube/review";
import { ROUTE_ICONS, ROUTE_LABELS, workflow, type Stage } from "@/pipeline/workflow";
import { AutoUpload } from "./auto-upload";
import { DirectionForm } from "./direction-form";
import { ConfirmLyricsButton } from "./image-forms";
import { LyricsEditor, LyricsForm } from "./lyrics-forms";
import { MusicImagesPanel } from "./music-images";
import { MusicUploader } from "./music-forms";
import { MusicUploadForm } from "./music-upload-form";
import { PhonePreview } from "./phone-preview";
import { RunStepButton } from "./run-step-button";
import { UploadKit } from "./upload-kit";
import { ReviewCard, YoutubeSheets } from "./youtube-sheets";
import { scenesChanged } from "@/pipeline/composed";
import { ReopenVideoButton } from "./reopen-buttons";

// 음악형(하박) 쇼츠 작업실: 생성형과 같은 한 페이지 3단.
//   왼쪽 음원·가사·이미지 | 가운데 휴대폰 미리보기 | 오른쪽 영상·업로드.
//   완성 영상이 생기면 오른쪽 칸이 유튜브 설명·댓글 → 올리기 전 확인 → 업로드가 된다(.workspace-review).

const NEXT_ACTION: Partial<Record<Stage, string>> = {
  audio: "음원을 올리세요. 음원 전체 길이가 쇼츠 길이가 됩니다(3분까지).",
  lyrics: "가사를 붙여 넣고 자동 맞추기를 누르세요. 제목·컨셉은 Claude 가 가사를 보고 짓고, 어긋난 줄은 직접 고치면 됩니다.",
  scenes: "곡에 맞는 이미지를 만들거나 올리세요.",
  video: "영상을 합성하고, 쇼츠 화면으로 확인한 뒤 승인하세요.",
  upload: "제목·설명을 확인하고 공개 상태를 골라 유튜브에 올리세요.",
};

const PRIVACY_LABELS = { public: "공개", unlisted: "일부 공개", private: "비공개" } as const;

const isFuture = (date: Date) => date.getTime() > Date.now();

/** 예약으로 고를 수 있는 가장 이른 시각(한국 시간 datetime-local 값). 제출까지 걸리는 시간을 5분 더 둔다. */
function earliestSchedule(): string {
  return kstInputValue(new Date(Date.now() + SCHEDULE_MIN_LEAD_MS + 5 * 60_000));
}

/** 한국 시간 "12월 19일". */
const monthDay = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric" });

export async function MusicEpisode({ episode, channel }: { episode: Episode; channel: Channel }) {
  const track = await getMusicTrack(episode.id);
  const editable = canEditMusic(episode);
  const segment = track ? musicSegment(track) : null;
  const lines = track?.lyricLines ?? null;
  const busy = isBusy(episode);
  const stale = isStale(episode);
  const availability = dispatchAvailability();
  const retryStep = runnableStep(episode);
  const plan = track?.imagePlan ?? null;
  const assets = await listAssets(episode.id);
  const images = plan ? sceneImages(assets, plan.version) : new Map();
  const finalVideo = assets.find((asset) => asset.kind === "final" && asset.url) ?? null;
  const scenesLeft = plan
    ? plan.scenes.filter((scene) => !images.has(scene.no)).length
    : segment
      ? sceneCount(segment.seconds)
      : 1;
  // 음악형의 render 는 장면 생성이 아니라 이미지 만들기.
  const stepLabel = (step: keyof typeof STEP_LABELS) => (step === "render" ? "이미지 만들기" : STEP_LABELS[step]);
  const flow = workflow(episode, {
    hasNarration: false,
    scenesLeft,
    hasAudio: Boolean(track),
    lyricsSynced: Boolean(lines?.length),
  });
  const canCompose =
    !busy && plan && scenesLeft === 0 && (episode.status === "rendering" || episode.status === "video_review");
  const directionEditable = canEditDirection(episode);
  const lastUpload = await latestUpload(episode.id);
  const upload = episode.youtubeVideoId ? lastUpload : null;
  // 올린 쇼츠를 되돌렸으면 영상 ID 는 비었고, 예전 업로드 기록만 남아 있다.
  const previousUpload = episode.youtubeVideoId ? null : lastUpload;

  // 최종 검수: 완성 영상이 있으면 업로드에 쓰는 문구로 쇼츠 화면·설명·댓글과 확인 목록을 보여 준다.
  const uploadFields = track ? musicUploadFields(track, episode, channel.descriptionFooter) : null;
  const uploadText = uploadFields ? musicUploadText(uploadFields) : null;
  const finalSeconds = Number(finalVideo?.meta.seconds ?? 0);
  const review =
    finalVideo?.url && uploadText
      ? {
          text: uploadText,
          composedAt: formatDateTime(finalVideo.createdAt),
          checks: reviewChecks({
            seconds: finalSeconds,
            maxSeconds: MUSIC_MAX_SECONDS,
            text: uploadText,
            clips: 0,
            shareAlike: false,
            pinnedComment: episode.pinnedComment,
          }),
        }
      : null;

  const before = !episode.youtubeVideoId && episode.status !== "uploaded";
  const ready = episode.status === "ready" || (episode.status === "failed" && episode.step === "upload");
  const uploadBlocked = !availability.ok
    ? availability.reason
    : channel.youtubeChannelId
      ? null
      : "채널 설정에 유튜브 채널 ID 가 없어 올릴 수 없습니다. 채널 → 채널 설정에서 넣으세요.";

  return (
    <div className="wide">
      <AutoRefresh active={busy && !stale} />
      <div className="ws-head">
        <Link href={`/channels/${episode.channel}`} className="back">
          ← {channelLabel(channel)}
        </Link>
        <h1>
          <span className="muted">#{episode.id}</span> {episode.topic}
        </h1>
        <div className="chips">
          <span className="badge">
            {ROUTE_ICONS.music} {ROUTE_LABELS.music}
          </span>
          {track ? <span className="badge">{formatClock(track.durationSeconds)}</span> : null}
          {plan ? <span className="badge">이미지 {plan.scenes.length}장</span> : null}
          <StatusBadge episode={episode} />
        </div>
      </div>

      <WorkflowStepper flow={flow} />

      <div className={`now now-${flow.activity ?? "done"}`}>
        <div className="now-text">
          {busy && !stale && episode.step && episode.stepState ? (
            <>
              <p className="now-title">
                {stepLabel(episode.step)} {STEP_STATE_LABELS[episode.stepState]}
                {episode.stepStartedAt ? (
                  <span className="muted small">
                    {" "}
                    · {formatElapsed(episode.stepStartedAt)} 경과 · 보통 {STEP_TYPICAL_DURATION[episode.step]}
                  </span>
                ) : null}
              </p>
              <p className="small">
                {episode.stepState === "pending"
                  ? "GitHub Actions 가 작업을 받기를 기다리는 중입니다(보통 30초 안)."
                  : (episode.stepProgress ?? "작업을 시작했습니다.")}
              </p>
            </>
          ) : stale ? (
            <p className="error">응답이 없습니다. Actions 가 멈췄을 수 있습니다. 다시 시도하세요.</p>
          ) : (
            <p className="now-title">
              {flow.activity === null
                ? "🎉 모든 단계가 끝났습니다."
                : flow.activity === "failed" && episode.step
                  ? `${stepLabel(episode.step)}에 실패했습니다. 다시 시도하세요.`
                  : flow.current === "lyrics" && lines?.length
                    ? "재생하면서 줄별 시각을 확인하고, 어긋난 줄만 고친 뒤 가사를 확정하세요."
                    : NEXT_ACTION[flow.current]}
            </p>
          )}
          {episode.error ? <p className="error prewrap small">{episode.error}</p> : null}
        </div>
        {retryStep && (episode.status === "failed" || stale) ? (
          <div className="now-action">
            <RunStepButton
              id={episode.id}
              step={retryStep}
              label={`${stepLabel(retryStep)} 다시 시도`}
              disabled={!availability.ok}
            />
          </div>
        ) : canCompose ? (
          <div className="now-action">
            <RunStepButton
              id={episode.id}
              step="compose"
              label={episode.status === "video_review" ? "다시 합성 (무료)" : "영상 합성 (무료)"}
              disabled={!availability.ok}
            />
          </div>
        ) : null}
      </div>

      <div className={review ? "workspace workspace-review" : "workspace"}>
        <div className="ws-main">
          <section id="audio" className="ws-card">
            <div className="ws-card-head">
              <div>
                <h2>음원</h2>
                <p className="ws-hint">
                  {track
                    ? `${track.fileName} · ${formatClock(track.durationSeconds)} · ${formatDateTime(track.updatedAt)} 올림`
                    : "음원 전체(3분까지)가 쇼츠 길이가 됩니다"}
                </p>
              </div>
            </div>
            {track ? <audio key={track.audioUrl} controls preload="metadata" src={track.audioUrl} /> : null}
            {editable ? (
              <MusicUploader episodeId={episode.id} replacing={Boolean(track)} />
            ) : track ? null : (
              <p className="muted small">지금은 음원을 올릴 수 없습니다.</p>
            )}
            {episode.outline || episode.scriptDirection || directionEditable ? (
              <details className="ws-fold" open={!track && Boolean(episode.outline)}>
                <summary>
                  컨셉·제작 방향 {episode.scriptDirection ? <span className="muted small">{episode.scriptDirection}</span> : null}
                </summary>
                {episode.outline ? (
                  <>
                    <p className="small prewrap">{episode.outline}</p>
                    <p className="muted small">
                      {lines?.length
                        ? "가사를 맞출 때 Claude 가 가사를 보고 지은 컨셉입니다. 장면 이미지를 만들 때 씁니다."
                        : "추천에서 고른 시나리오입니다. Suno 에서 음원을 만들 때 참고하세요(가사를 맞추면 Claude 가 컨셉을 다시 짓습니다)."}
                    </p>
                  </>
                ) : null}
                {directionEditable ? (
                  <DirectionForm
                    episodeId={episode.id}
                    direction={episode.scriptDirection}
                    music
                    note="저장하면 다음 가사 맞추기(제목·컨셉 짓기)와 다음 이미지 구성부터 들어갑니다. 이미 만든 이미지 구성에 반영하려면 이미지 칸의 '구성 다시 짜기'를 누르세요."
                  />
                ) : null}
              </details>
            ) : null}
          </section>

          <section id="lyrics" className="ws-card">
            <div className="ws-card-head">
              <div>
                <h2>가사</h2>
                <p className="ws-hint">
                  {lines?.length ? `${lines.length}줄 · ${editable ? "맞춘 시각을 확인하세요" : "확정"}` : "아직 맞추기 전"}
                </p>
              </div>
            </div>
            {!track || !segment ? (
              <p className="muted small">음원을 먼저 올리세요.</p>
            ) : (
              <>
                {lines?.length ? (
                  editable ? (
                    <>
                      <p className="muted small">
                        재생하면서 지금 부르는 줄이 맞게 바뀌는지 보세요. 어긋난 줄은 ±0.1초로 옮기거나, &ldquo;탭으로
                        맞추기&rdquo;로 줄이 시작할 때마다 눌러 다시 찍습니다. &ldquo;짐작&rdquo; 줄은 소리에서 찾지 못해 앞뒤 줄
                        사이에 넣은 것입니다.
                      </p>
                      <LyricsTimes episode={episode} track={track} lines={lines} segment={segment} editable />
                    </>
                  ) : (
                    <details className="ws-fold">
                      <summary>줄별 시각 보기</summary>
                      <LyricsTimes episode={episode} track={track} lines={lines} segment={segment} editable={false} />
                    </details>
                  )
                ) : null}
                {editable || !track.lyrics ? (
                  lines?.length ? (
                    <details className="ws-fold">
                      <summary>가사 다시 붙여 넣기</summary>
                      <LyricsInput episodeId={episode.id} track={track} aligned disabled={!editable} />
                    </details>
                  ) : (
                    <LyricsInput episodeId={episode.id} track={track} aligned={false} disabled={!editable} />
                  )
                ) : null}
                {editable && lines?.length ? <ConfirmLyricsButton episodeId={episode.id} /> : null}
              </>
            )}
          </section>

          <section id="scenes" className="ws-card">
            <div className="ws-card-head">
              <div>
                <h2>이미지</h2>
                <p className="ws-hint">
                  {plan
                    ? scenesLeft
                      ? `${plan.scenes.length}장 중 ${scenesLeft}장 남음`
                      : `${plan.scenes.length}장 · 가사가 바뀌는 곳에서 넘어갑니다`
                    : `곡 길이에 맞춰 ${scenesLeft}장`}
                </p>
              </div>
            </div>
            {lines?.length && segment ? (
              <MusicImagesPanel
                episode={episode}
                plan={plan}
                images={images}
                lines={lines}
                segmentSeconds={segment.seconds}
                canDispatch={availability.ok}
                dispatchReason={availability.ok ? null : availability.reason}
              />
            ) : (
              <p className="muted small">가사를 맞추고 확정하면 곡에 맞는 이미지를 만듭니다.</p>
            )}
          </section>
        </div>

        <aside className={finalVideo?.url ? "ws-preview" : "ws-preview ws-preview-empty"} aria-label="미리보기">
          <PhonePreview
            finalUrl={finalVideo?.url ?? null}
            finalCaption={finalVideo ? `${finalSeconds.toFixed(1)}초 · ${formatDateTime(finalVideo.createdAt)} 합성` : null}
            scenes={[]}
            narrationUrl={null}
            shorts={review ? { channel: channel.name, emoji: channel.emoji, title: review.text.title } : null}
            emptyHint="이미지를 만들면 이어서 합성한 영상이 여기에 나옵니다"
            edit={
              lines?.length
                ? {
                    episodeId: episode.id,
                    saved: composeSettings(episode, channel),
                    composed: finalVideo ? composedWith(finalVideo.meta) : null,
                    music: true,
                    lockedReason: canEditCompose(episode)
                      ? null
                      : busy
                        ? "진행 중인 단계가 끝난 뒤에 바꿀 수 있습니다."
                        : "영상을 승인한 뒤입니다. 바꾸려면 “올리기 전 확인”의 “영상 다시 고치기”로 되돌리세요.",
                    canRecompose: Boolean(canCompose) && availability.ok,
                    sample: lines.find((line) => line.text.trim())?.text,
                  }
                : null
            }
          />
        </aside>

        {/* 검수 단계에서는 이 칸이 설명·댓글 → 확인 → 업로드가 되고, 좁은 화면에서 음원·가사보다 먼저 나온다(.workspace-review). */}
        <div className="ws-side">
          {review ? (
            <YoutubeSheets
              episodeId={episode.id}
              text={review.text}
              channelName={channel.name}
              channelEmoji={channel.emoji}
              dateLabel={monthDay.format(upload?.publishedAt ?? episode.scheduledAt ?? new Date())}
              pinnedComment={episode.pinnedComment}
              commentMax={PINNED_COMMENT_MAX}
              watchHref={episode.youtubeVideoId ? watchUrl(episode.youtubeVideoId) : null}
            />
          ) : null}

          {review ? (
            <ReviewCard
              episodeId={episode.id}
              hint={`${finalSeconds.toFixed(1)}초 · ${review.composedAt} 합성`}
              checks={review.checks}
              approval={
                episode.status !== "video_review"
                  ? "done"
                  : busy
                    ? "busy"
                    : plan && scenesChanged(finalVideo ?? undefined, plan.scenes, images)
                      ? "stale"
                      : "open"
              }
              reopen={
                canReopenVideo(episode) ? (
                  <ReopenVideoButton
                    episodeId={episode.id}
                    uploaded={Boolean(episode.youtubeVideoId)}
                    hint="가사 자막 크기를 바꿔 다시 합성하거나 이미지를 고칠 수 있고, 음원·가사까지 고치려면 이어서 이미지 칸의 “음원·가사 다시 고치기”를 누르세요."
                  />
                ) : null
              }
            />
          ) : (
            <section id="video" className="ws-card ws-card-muted">
              <h2>완성 영상</h2>
              <p className="muted small">이미지가 모두 준비되면 영상을 합성합니다(무료). 이미지를 만들면 이어서 자동으로 합성합니다.</p>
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
            {track && finalVideo?.url && uploadFields && uploadText ? (
              <>
                {ready && before ? (
                  <AutoUpload
                    episodeId={episode.id}
                    target={channel.youtubeChannelId ? `${channelLabel(channel)} (${channel.youtubeChannelId})` : null}
                    minPublishAt={earliestSchedule()}
                    retry={episode.status === "failed" || stale}
                    disabled={Boolean(uploadBlocked) || (busy && !stale)}
                    disabledReason={uploadBlocked}
                    note="“유튜브에 보이는 모습”의 제목·설명·태그·합성 콘텐츠 표시 그대로 올립니다(고쳤으면 먼저 저장). 아동용 아님, 카테고리 음악. 업로드 큐에서 날짜를 정해도 같은 문구로 올라갑니다."
                  />
                ) : before ? (
                  <p className="muted small">영상을 승인하면 여기서 유튜브에 올립니다. 문구는 미리 고쳐 둘 수 있습니다.</p>
                ) : null}
                {before ? (
                  <details className="ws-fold">
                    <summary>
                      제목·설명·태그 고치기 {track.uploadText ? null : <span className="muted small">기본값</span>}
                    </summary>
                    <MusicUploadForm
                      key={JSON.stringify(uploadFields)}
                      episodeId={episode.id}
                      {...uploadFields}
                      saved={Boolean(track.uploadText)}
                      editable={!busy || stale}
                    />
                  </details>
                ) : null}
                {episode.status === "ready" || episode.status === "uploaded" ? (
                  <details className="ws-fold" open={episode.status === "uploaded" && !episode.youtubeVideoId}>
                    <summary>직접 올리기 (파일·문구 복사)</summary>
                    <UploadKit
                      episodeId={episode.id}
                      downloadUrl={`${finalVideo.url}?download=1`}
                      {...uploadText}
                      canMark={episode.status === "ready" && (!busy || stale)}
                      category="음악"
                      syntheticReason={uploadText.synthetic ? "AI 음원·AI 이미지를 썼습니다" : "표시하지 않음"}
                    />
                  </details>
                ) : null}
              </>
            ) : !episode.youtubeVideoId ? (
              <p className="muted small">영상을 합성하고 승인하면 여기서 유튜브에 올립니다.</p>
            ) : null}
          </section>

          <p className="muted small meta">
            만든 시각 {formatDateTime(episode.createdAt)} · 마지막 변경 {formatDateTime(episode.updatedAt)}
          </p>
        </div>
      </div>
    </div>
  );
}

type Track = NonNullable<Awaited<ReturnType<typeof getMusicTrack>>>;

/** 줄별 시각 조정(가사 맞추기가 끝나 다시 그리면 처음 값으로). */
function LyricsTimes({
  episode,
  track,
  lines,
  segment,
  editable,
}: {
  episode: Episode;
  track: Track;
  lines: NonNullable<Track["lyricLines"]>;
  segment: NonNullable<ReturnType<typeof musicSegment>>;
  editable: boolean;
}) {
  return (
    <LyricsEditor
      key={`${track.audioUrl}|${track.lyrics}|${episode.step === "align" ? (episode.stepStartedAt?.toISOString() ?? "") : ""}`}
      episodeId={episode.id}
      audioUrl={track.audioUrl}
      lines={lines}
      segment={segment}
      editable={editable}
    />
  );
}

/** 가사 붙여 넣기 + 자동 맞추기(자동 만들기 버튼에 이미지 장수·예상 비용을 적는다). */
function LyricsInput({
  episodeId,
  track,
  aligned,
  disabled,
}: {
  episodeId: number;
  track: Track;
  aligned: boolean;
  disabled: boolean;
}) {
  const images = sceneCount(track.durationSeconds);
  return (
    <LyricsForm
      episodeId={episodeId}
      lyrics={track.lyrics}
      aligned={aligned}
      disabled={disabled}
      autoLabel={`자동 만들기 (가사 → 이미지 ${images}장 → 영상 · ${usdLabel(images * sceneUsd("image"))} + Claude $0.02 미만 · 10분 안팎)`}
    />
  );
}
