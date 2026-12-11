import Link from "next/link";
import { AutoRefresh } from "@/components/auto-refresh";
import { StatusBadge } from "@/components/status-badge";
import { WorkflowTabs } from "@/components/workflow-steps";
import { formatClock, formatDateTime, formatElapsed, kstInputValue } from "@/lib/format";
import { dispatchAvailability } from "@/lib/github";
import { channelLabel, type Channel } from "@/pipeline/channels";
import { canEditDirection, latestUpload, SCHEDULE_MIN_LEAD_MS, type Episode } from "@/pipeline/episodes";
import { isBusy, STEP_LABELS, STEP_STATE_LABELS, STEP_TYPICAL_DURATION } from "@/pipeline/status";
import { isStale, runnableStep } from "@/pipeline/trigger";
import { listAssets } from "@/pipeline/assets";
import { canEditMusic, musicSegment } from "@/pipeline/music/rules";
import { sceneCount, sceneImages } from "@/pipeline/music/scenes";
import { getMusicTrack } from "@/pipeline/music/track";
import { costLabel, currentModels, sceneCost } from "@/pipeline/steps/render";
import { musicUploadFields, musicUploadText } from "@/pipeline/music/upload";
import { studioUrl, watchUrl } from "@/pipeline/youtube/links";
import { isStage, ROUTE_ICONS, ROUTE_LABELS, ROUTE_STAGES, stageLabel, workflow, type Stage } from "@/pipeline/workflow";
import { AutoUpload } from "./auto-upload";
import { DirectionForm } from "./direction-form";
import { ConfirmLyricsButton } from "./image-forms";
import { LyricsEditor, LyricsForm } from "./lyrics-forms";
import { MusicImagesPanel } from "./music-images";
import { MusicUploader } from "./music-forms";
import { MusicUploadForm } from "./music-upload-form";
import { RunStepButton } from "./run-step-button";
import { UploadKit } from "./upload-kit";
import { VideoReview } from "./video-review";

// 음악형 쇼츠 화면: 음원 → 가사 → 이미지 → 영상 → 업로드.
// 음원 올리기·구간 고르기, 가사 맞추기(자동 + 직접 조정), 이미지(생성·직접 올리기), 영상 합성·승인. 업로드는 다음 PR.

const NEXT_ACTION: Partial<Record<Stage, string>> = {
  audio: "음원을 올리세요. 음원 전체 길이가 쇼츠 길이가 됩니다(3분까지).",
  lyrics: "가사를 붙여 넣고 자동 맞추기를 누르세요. 제목·컨셉은 Claude 가 가사를 보고 짓고, 어긋난 줄은 직접 고치면 됩니다.",
  scenes: "곡에 맞는 이미지를 만들거나 올리세요.",
  video: "영상을 합성하고, 휴대폰으로 확인한 뒤 승인하세요.",
  upload: "제목·설명·태그를 적고 유튜브에 올리세요.",
};

const PRIVACY_LABELS = { public: "공개", unlisted: "일부 공개", private: "비공개" } as const;

const isFuture = (date: Date) => date.getTime() > Date.now();

/** 예약으로 고를 수 있는 가장 이른 시각(한국 시간 datetime-local 값). 제출까지 걸리는 시간을 5분 더 둔다. */
function earliestSchedule(): string {
  return kstInputValue(new Date(Date.now() + SCHEDULE_MIN_LEAD_MS + 5 * 60_000));
}

export async function MusicEpisode({ episode, channel, tab: tabParam }: { episode: Episode; channel: Channel; tab: unknown }) {
  const track = await getMusicTrack(episode.id);
  const editable = canEditMusic(episode);
  const segment = track ? musicSegment(track) : null;
  const lines = track?.lyricLines ?? null;
  const busy = isBusy(episode);
  const stale = isStale(episode);
  const availability = dispatchAvailability();
  const retryStep = runnableStep(episode);
  const plan = track?.imagePlan ?? null;
  const [assets, models] = await Promise.all([listAssets(episode.id), currentModels()]);
  const imageCost = sceneCost("image", models.image);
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
  const tab: Stage = isStage(tabParam) && ROUTE_STAGES.music.includes(tabParam) ? tabParam : flow.current;

  return (
    <>
      <AutoRefresh active={busy && !stale} />
      <Link href={`/channels/${episode.channel}`} className="back">
        ← {channelLabel(channel)}
      </Link>
      <div className="row between episode-head">
        <h1>
          <span className="muted">#{episode.id}</span> {episode.topic}
        </h1>
        <StatusBadge episode={episode} />
      </div>
      <p className="muted small route-label">
        {ROUTE_ICONS.music} {ROUTE_LABELS.music}
        {track ? ` · ${formatClock(track.durationSeconds)} (음원 전체)` : ""}
      </p>

      <WorkflowTabs episodeId={episode.id} flow={flow} active={tab} />

      <div className={`now now-${flow.activity ?? "done"}`}>
        {busy && !stale && episode.step && episode.stepState ? (
          <>
            <p className="now-title">
              {stepLabel(episode.step)} {STEP_STATE_LABELS[episode.stepState]}
              {episode.stepStartedAt ? <span className="muted small"> · {formatElapsed(episode.stepStartedAt)} 경과</span> : null}
            </p>
            <p>
              {episode.stepState === "pending"
                ? "GitHub Actions 가 작업을 받기를 기다리는 중입니다. 보통 30초 안에 시작합니다."
                : (episode.stepProgress ?? "작업을 시작했습니다.")}
            </p>
            <p className="muted small">
              보통 {STEP_TYPICAL_DURATION[episode.step]} 걸립니다. 이 화면은 5초마다 자동으로 새로 고칩니다.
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
        {retryStep && (episode.status === "failed" || stale) ? (
          <RunStepButton
            id={episode.id}
            step={retryStep}
            label={`${stepLabel(retryStep)} 다시 시도`}
            disabled={!availability.ok}
          />
        ) : null}
        {tab !== flow.current && flow.activity ? (
          <Link href={`/episodes/${episode.id}?tab=${flow.current}`} scroll={false} className="button small-button">
            {stageLabel("music", flow.current)} 단계로 가기 →
          </Link>
        ) : null}
      </div>

      <div className="tab-panel">
        {tab === "audio" ? (
          <>
            {episode.outline ? (
              <section>
                <h2>컨셉</h2>
                <p className="muted small">
                  {track?.lyricLines?.length
                    ? "가사를 맞출 때 Claude 가 가사를 보고 지었습니다. 장면 이미지를 만들 때 씁니다."
                    : "추천에서 고른 시나리오입니다. Suno 에서 음원을 만들 때 참고하세요(가사를 맞추면 Claude 가 컨셉을 다시 짓습니다)."}
                </p>
                <p className="prewrap">{episode.outline}</p>
              </section>
            ) : null}
            {track && segment ? (
              <section className="stack">
                <h2>음원</h2>
                <p className="muted small">
                  {track.fileName} · {formatClock(track.durationSeconds)} · {formatDateTime(track.updatedAt)} 올림
                </p>
                <audio key={track.audioUrl} controls preload="metadata" src={track.audioUrl} />
                <p className="muted small">음원 전체({formatClock(track.durationSeconds)})가 쇼츠 길이가 됩니다.</p>
              </section>
            ) : null}
            {editable ? (
              <section>
                <MusicUploader episodeId={episode.id} replacing={Boolean(track)} />
              </section>
            ) : track ? (
              <p className="muted small">다음 단계로 넘어가서 음원·구간은 바꿀 수 없습니다.</p>
            ) : (
              <Empty>지금은 음원을 올릴 수 없습니다.</Empty>
            )}
          </>
        ) : tab === "lyrics" ? (
          !track || !segment ? (
            <Empty>음원을 먼저 올리세요.</Empty>
          ) : (
            <>
              {lines?.length ? (
                <section className="stack">
                  <h2>줄별 시각</h2>
                  <p className="muted small">
                    재생하면서 지금 부르는 줄이 맞게 바뀌는지 보세요. 어긋난 줄은 ±0.1초로 옮기거나, &ldquo;탭으로 맞추기&rdquo;로
                    줄이 시작할 때마다 눌러 다시 찍습니다. &ldquo;짐작&rdquo; 줄은 소리에서 찾지 못해 앞뒤 줄 사이에 넣은
                    것입니다.
                  </p>
                  <LyricsEditor
                    key={`${track.audioUrl}|${track.lyrics}|${episode.step === "align" ? (episode.stepStartedAt?.toISOString() ?? "") : ""}`}
                    episodeId={episode.id}
                    audioUrl={track.audioUrl}
                    lines={lines}
                    segment={segment}
                    editable={editable}
                  />
                </section>
              ) : null}
              {canEditDirection(episode) ? (
                <section className="stack">
                  <DirectionForm
                    episodeId={episode.id}
                    direction={episode.scriptDirection}
                    music
                    note="저장하면 다음 가사 맞추기(제목·컨셉 짓기)와 다음 이미지 구성부터 들어갑니다. 이미 만든 이미지 구성에 반영하려면 이미지 탭의 '구성 다시 짜기'를 누르세요."
                  />
                </section>
              ) : episode.scriptDirection ? (
                <p className="muted small prewrap">제작 방향: {episode.scriptDirection}</p>
              ) : null}
              <section className="stack">
                {editable || !track.lyrics ? (
                  <LyricsForm
                    episodeId={episode.id}
                    lyrics={track.lyrics}
                    aligned={Boolean(lines?.length)}
                    disabled={!editable}
                    autoLabel={`자동 만들기 (가사 → 이미지 ${sceneCount(track.durationSeconds)}장 → 영상 · ${costLabel({
                      credits: sceneCount(track.durationSeconds) * imageCost.credits,
                      usd: sceneCount(track.durationSeconds) * imageCost.usd,
                    })} + Claude $0.02 미만 · 10분 안팎)`}
                  />
                ) : (
                  <pre className="raw prewrap">{track.lyrics}</pre>
                )}
              </section>
              {editable && lines?.length ? (
                <section className="stack">
                  <ConfirmLyricsButton episodeId={episode.id} />
                </section>
              ) : null}
            </>
          )
        ) : tab === "scenes" ? (
          lines?.length && segment ? (
            <MusicImagesPanel
              episode={episode}
              plan={plan}
              images={images}
              lines={lines}
              segmentSeconds={segment.seconds}
              canDispatch={availability.ok}
              dispatchReason={availability.ok ? null : availability.reason}
              imageModel={models.image}
            />
          ) : (
            <Empty>가사를 맞추고 확정하면 곡에 맞는 이미지를 만듭니다.</Empty>
          )
        ) : tab === "video" ? (
          <>
            {!busy && plan && scenesLeft === 0 && (episode.status === "rendering" || episode.status === "video_review") ? (
              <section className="stack">
                <RunStepButton
                  id={episode.id}
                  step="compose"
                  label={episode.status === "video_review" ? "다시 합성 (크레딧 없음)" : "영상 합성 (크레딧 없음)"}
                  disabled={!availability.ok}
                />
                {!availability.ok ? <p className="warn small">{availability.reason}</p> : null}
                <p className="muted small">
                  고른 구간의 음원에 장면 이미지를 이어 붙이고(장면이 바뀌는 곳에서 이미지가 바뀜), 가사는 부르는 만큼 노란색으로
                  차오르는 자막으로 넣습니다.
                </p>
              </section>
            ) : null}
            {finalVideo?.url ? (
              <VideoReview
                episodeId={episode.id}
                url={finalVideo.url}
                caption={`${Number(finalVideo.meta.seconds ?? 0).toFixed(1)}초 · ${formatDateTime(finalVideo.createdAt)} 합성`}
                reviewing={episode.status === "video_review" && !busy}
                note="휴대폰에서 가사 자막 타이밍·이미지·음량을 확인하고 승인하세요. 이미지를 바꾸려면 이미지 탭에서 고친 뒤 다시 합성하고, 가사 시각을 고치려면 이미지 탭 아래 '음원·가사 다시 고치기'를 누르세요."
              />
            ) : (
              <Empty>이미지가 모두 준비되면 영상을 합성합니다(크레딧 없음). 이미지를 만들면 이어서 자동으로 합성합니다.</Empty>
            )}
          </>
        ) : tab === "upload" ? (
          <MusicUploadTab episode={episode} channel={channel} track={track} finalUrl={finalVideo?.url ?? null} />
        ) : null}
      </div>

      <p className="muted small meta">
        만든 시각 {formatDateTime(episode.createdAt)} · 마지막 변경 {formatDateTime(episode.updatedAt)}
      </p>
    </>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="empty muted">{children}</p>;
}

/** 업로드 탭: 올린 영상 · 유튜브 제목·설명·태그 · 자동 올리기 · 직접 올리기. 업로드 큐에서 예약해도 같은 문구로 올라간다. */
async function MusicUploadTab({
  episode,
  channel,
  track,
  finalUrl,
}: {
  episode: Episode;
  channel: Channel;
  track: Awaited<ReturnType<typeof getMusicTrack>>;
  finalUrl: string | null;
}) {
  if (!track || !finalUrl) return <Empty>영상을 합성하고 승인하면 유튜브 제목·설명·태그를 정하고 올립니다.</Empty>;
  const fields = musicUploadFields(track, episode, channel.descriptionFooter);
  const text = musicUploadText(fields);
  const busy = isBusy(episode) && !isStale(episode);
  const before = !episode.youtubeVideoId && episode.status !== "uploaded";
  const ready = episode.status === "ready" || (episode.status === "failed" && episode.step === "upload");
  const availability = dispatchAvailability();
  const blocked = !availability.ok
    ? availability.reason
    : channel.youtubeChannelId
      ? null
      : "채널 설정에 유튜브 채널 ID 가 없어 올릴 수 없습니다. 채널 → 채널 설정에서 넣으세요.";
  const upload = episode.youtubeVideoId ? await latestUpload(episode.id) : null;
  return (
    <>
      {episode.youtubeVideoId ? (
        <section>
          <h2>올린 영상</h2>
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
        </section>
      ) : null}
      {before ? (
        <section>
          <MusicUploadForm
            key={JSON.stringify(fields)}
            episodeId={episode.id}
            {...fields}
            saved={Boolean(track.uploadText)}
            editable={!busy}
          />
        </section>
      ) : null}
      {ready && before ? (
        <AutoUpload
          episodeId={episode.id}
          target={channel.youtubeChannelId ? `${channelLabel(channel)} (${channel.youtubeChannelId})` : null}
          minPublishAt={earliestSchedule()}
          retry={episode.status === "failed" || isStale(episode)}
          disabled={Boolean(blocked) || busy}
          disabledReason={blocked}
          note="위 제목·설명·태그·합성 콘텐츠 표시로 올립니다(고쳤으면 먼저 저장). 아동용 아님, 카테고리 음악. 업로드 큐에서 날짜를 정해도 같은 문구로 올라갑니다."
        />
      ) : before ? (
        <p className="muted small">영상 탭에서 영상을 승인하면 유튜브에 올릴 수 있습니다. 문구는 미리 고쳐 둘 수 있습니다.</p>
      ) : null}
      {episode.status === "ready" || episode.status === "uploaded" ? (
        <details className="manual" open={episode.status === "uploaded" && !episode.youtubeVideoId}>
          <summary>직접 올리기 (YouTube 앱에서)</summary>
          <UploadKit
            episodeId={episode.id}
            downloadUrl={`${finalUrl}?download=1`}
            {...text}
            canMark={episode.status === "ready" && !busy}
            category="음악"
            syntheticReason={text.synthetic ? "AI 음원·AI 이미지를 썼습니다" : "표시하지 않음"}
          />
        </details>
      ) : null}
    </>
  );
}
