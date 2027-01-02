import Link from "next/link";
import { notFound } from "next/navigation";
import { AiReviews } from "@/components/ai-reviews";
import { AutoRefresh } from "@/components/auto-refresh";
import { requireSession } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import { dispatchAvailability } from "@/lib/github";
import { slotFor } from "@/pipeline/autopilot/plan";
import { isRunActive, listRuns, pausedReason, reviewsOf, RUN_STATUS_LABELS, spentThisMonth, type AiReview, type RunStatus } from "@/pipeline/autopilot/store";
import { droppedTopics, queuedTopics, type Topic } from "@/pipeline/autopilot/topics";
import { getChannel } from "@/pipeline/channels";
import { getSettings } from "@/pipeline/settings";
import { DEFAULT_VOICE_MODEL, pickVoice, VOICES, voiceLabel } from "@/pipeline/voices";
import { AutopilotForm, MakeNowButton } from "./autopilot-forms";

export const dynamic = "force-dynamic";

/** 한 편 예상 비용(USD): 첫 실제 실행(생성형 $0.37, 편집형 $0.10)에 주제 검증과 탈락한 대본 몫을 더한 값. */
const COST_PER_SHORT = { ai: 0.45, clips: 0.2 };

const BADGES: Record<RunStatus, string> = { running: "badge badge-busy", ready: "badge badge-busy", scheduled: "badge badge-ready", review: "badge badge-ready", failed: "badge badge-failed" };

function TopicCard({ topic, reviews }: { topic: Topic; reviews: AiReview[] }) {
  return (
    <li className="card">
      <div className="row between">
        <strong>
          <Link href={`/episodes/${topic.episodeId}`}>{topic.title}</Link>
        </strong>
        {topic.score === null ? null : <span className="badge">{topic.score}점</span>}
      </div>
      {topic.reason ? <p className="small prewrap">{topic.reason}</p> : null}
      <AiReviews reviews={reviews} />
    </li>
  );
}

/** 렌더 중에 Date.now() 를 직접 부르지 않게(react-hooks/purity) 모듈 함수로 둔다. */
const clock = () => Date.now();

export default async function AutopilotPage({ params }: PageProps<"/channels/[slug]/autopilot">) {
  await requireSession();
  const channel = await getChannel((await params).slug);
  if (!channel || channel.route === "music") notFound();
  const now = clock();
  const [runs, spent, paused, slot, settings, queued, dropped] = await Promise.all([
    listRuns(channel.slug),
    spentThisMonth(channel.slug),
    pausedReason(channel.slug, channel.autopilot),
    slotFor(channel, now),
    getSettings(),
    queuedTopics(channel.slug),
    droppedTopics(channel.slug),
  ]);
  const reviews = await reviewsOf([...new Set([...runs.flatMap((run) => run.episodeId ?? []), ...[...queued, ...dropped].map((topic) => topic.episodeId)])]);
  const active = runs.some((run) => isRunActive(run, now));
  const cost = COST_PER_SHORT[channel.route];
  const { enabled, everyDays, hour, monthlyUsd } = channel.autopilot;

  return (
    <>
      <AutoRefresh active={active} />
      <section className="stack">
        <h2>자동 운전 {enabled ? "켜짐" : "꺼짐"}</h2>
        {enabled && paused ? <p className="callout warn-box small">{paused}</p> : null}
        <p className="small">
          {enabled && !paused ? (
            <>
              다음 공개: <strong>{formatDateTime(slot)}</strong> · 하루나 이틀 전 아침에 만듭니다.
            </>
          ) : (
            "켜면 정한 주기마다 한 편씩 만들어 예약 공개로 올립니다. 꺼 둔 동안 '지금 한 편 만들기'로 만든 영상은 올리지 않고 확인을 기다립니다."
          )}{" "}
          이번 달 비용 ${spent.toFixed(2)} / ${monthlyUsd}
        </p>
        <ol className="small muted setup-steps">
          <li>큐가 비면 주제 3개를 추천받아 대본까지 씁니다</li>
          <li>AI 가 셋을 비교해 재미·대중성·쇼츠 적합성을 보고, 사실과 표현도 검토합니다</li>
          <li>7점(OK)까지 3번 고쳐 봅니다. OK 는 모두 큐에 넣고, 없으면 6점 이상 중 가장 높은 하나를, 그것도 없으면 새로 추천받습니다. 주기마다 하나씩 꺼냅니다</li>
          <li>정한 목소리로 내레이션을, 장면마다 이미지를 준비합니다</li>
          <li>영상을 합성합니다</li>
          <li>AI 가 완성 영상의 화면·소리를 검토합니다(막힌 장면은 다시 만들기)</li>
          <li>유튜브에 비공개로 올리고 공개 시각을 예약합니다</li>
        </ol>
        <MakeNowButton slug={channel.slug} disabled={active || !dispatchAvailability().ok} cost={cost} />
      </section>

      <section className="stack">
        <h2>만들 차례를 기다리는 주제 {queued.length ? `(${queued.length})` : ""}</h2>
        {queued.length ? (
          <ul className="cards">
            {queued.map((topic) => (
              <TopicCard key={topic.id} topic={topic} reviews={reviews.get(topic.episodeId) ?? []} />
            ))}
          </ul>
        ) : (
          <p className="muted small">큐가 비었습니다. 다음 실행에서 주제 3개를 새로 추천받아 검증합니다.</p>
        )}
        {dropped.length ? (
          <details className="manual">
            <summary>탈락한 주제 (최근 {dropped.length}개)</summary>
            <p className="muted small">영상으로 만들지 않습니다. 살리고 싶으면 제목을 눌러 대본을 고치고 승인하면 직접 이어서 만들 수 있습니다.</p>
            <ul className="cards">
              {dropped.map((topic) => (
                <TopicCard key={topic.id} topic={topic} reviews={reviews.get(topic.episodeId) ?? []} />
              ))}
            </ul>
          </details>
        ) : null}
      </section>

      <section className="stack">
        <h2>최근 실행</h2>
        {runs.length ? (
          <ul className="cards">
            {runs.map((run) => (
              <li key={run.id} className="card">
                <div className="row between">
                  <strong>
                    {run.episodeId ? <Link href={`/episodes/${run.episodeId}`}>쇼츠 #{run.episodeId}</Link> : run.status === "failed" ? "주제를 고르다 멈춤" : "주제 고르는 중"}
                  </strong>
                  <span className={BADGES[run.status]}>{RUN_STATUS_LABELS[run.status]}</span>
                </div>
                <p className="muted small">
                  {formatDateTime(run.createdAt)} 시작 · {formatDateTime(run.publishAt)} 공개분
                  {run.runUrl ? (
                    <>
                      {" · "}
                      <a href={run.runUrl} target="_blank" rel="noreferrer">
                        실행 기록
                      </a>
                    </>
                  ) : null}
                </p>
                {run.progress ? <p className="small">{run.progress}</p> : null}
                {run.error ? <p className="error prewrap small">{run.error}</p> : null}
                {run.episodeId ? <AiReviews reviews={reviews.get(run.episodeId) ?? []} /> : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted small">아직 실행한 적이 없습니다.</p>
        )}
      </section>

      <section className="stack">
        <h2>설정</h2>
        <AutopilotForm
          slug={channel.slug}
          values={{
            enabled,
            everyDays,
            hour,
            monthlyUsd,
            voiceId: pickVoice(DEFAULT_VOICE_MODEL, channel.voiceId, settings.voice).id,
            subtitleFont: channel.subtitleFont,
            narrationSpeed: channel.narrationSpeed,
          }}
          voices={VOICES.map((voice) => ({ id: voice.id, label: voiceLabel(voice) }))}
          costPerShort={cost}
        />
      </section>
    </>
  );
}
