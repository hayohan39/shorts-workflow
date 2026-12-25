import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/auto-refresh";
import { requireSession } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import { dispatchAvailability } from "@/lib/github";
import { slotFor } from "@/pipeline/autopilot/plan";
import { isRunActive, listRuns, pausedReason, RUN_STATUS_LABELS, spentThisMonth, type RunStatus } from "@/pipeline/autopilot/store";
import { getChannel } from "@/pipeline/channels";
import { getSettings } from "@/pipeline/settings";
import { DEFAULT_VOICE_MODEL, pickVoice, VOICES, voiceLabel } from "@/pipeline/voices";
import { AutopilotForm, MakeNowButton } from "./autopilot-forms";

export const dynamic = "force-dynamic";

/** 한 편 예상 비용(USD): 생성형은 이미지 4~7장, 편집형은 무료 소재. 둘 다 AI 리뷰(Sonnet)를 더한 값. */
const COST_PER_SHORT = { ai: 0.35, clips: 0.15 };

const BADGES: Record<RunStatus, string> = { running: "badge badge-busy", ready: "badge badge-busy", scheduled: "badge badge-ready", failed: "badge badge-failed" };

/** 렌더 중에 Date.now() 를 직접 부르지 않게(react-hooks/purity) 모듈 함수로 둔다. */
const clock = () => Date.now();

export default async function AutopilotPage({ params }: PageProps<"/channels/[slug]/autopilot">) {
  await requireSession();
  const channel = await getChannel((await params).slug);
  if (!channel || channel.route === "music") notFound();
  const now = clock();
  const [runs, spent, paused, slot, settings] = await Promise.all([
    listRuns(channel.slug),
    spentThisMonth(channel.slug),
    pausedReason(channel.slug, channel.autopilot),
    slotFor(channel, now),
    getSettings(),
  ]);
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
            "켜면 정한 주기마다 한 편씩 만들어 예약 공개로 올립니다."
          )}{" "}
          이번 달 비용 ${spent.toFixed(2)} / ${monthlyUsd}
        </p>
        <ol className="small muted setup-steps">
          <li>주제를 고르고 대본을 씁니다</li>
          <li>AI 가 대본을 검토합니다(막히면 고쳐 쓰기)</li>
          <li>정한 목소리로 내레이션을, 장면마다 이미지를 준비합니다</li>
          <li>영상을 합성합니다</li>
          <li>AI 가 완성 영상의 화면·소리를 검토합니다(막힌 장면은 다시 만들기)</li>
          <li>유튜브에 비공개로 올리고 공개 시각을 예약합니다</li>
        </ol>
        <MakeNowButton slug={channel.slug} disabled={active || !dispatchAvailability().ok} cost={cost} />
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
