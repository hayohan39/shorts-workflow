import Link from "next/link";
import { AutoRefresh } from "@/components/auto-refresh";
import { EpisodeCards } from "@/components/episode-cards";
import { requireSession } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import { autopilotEpisodeIds } from "@/pipeline/autopilot/store";
import { parkedEpisodes } from "@/pipeline/autopilot/topics";
import { channelLabel, listChannels } from "@/pipeline/channels";
import { monthlyActualCost, utcMonthStart } from "@/pipeline/costs";
import { monthlyGenerationUsd } from "@/pipeline/generation-cost";
import { listEpisodes, uploadedCounts } from "@/pipeline/episodes";
import { formatUsd } from "@/pipeline/script/pricing";
import { scriptCostSince } from "@/pipeline/scripts";
import { getReport } from "@/pipeline/stats/report";
import { isBusy } from "@/pipeline/status";
import { ROUTE_ICONS, ROUTE_LABELS, workflow } from "@/pipeline/workflow";

export const dynamic = "force-dynamic";

/** 첫 화면: 이번 달 사용량, 채널별 현황, 채널을 가리지 않고 지금 내가 볼 에피소드. */
export default async function HomePage() {
  await requireSession();
  const [channels, unfinished, uploaded, generation, actual, calculated, piloted, report, parked] = await Promise.all([
    listChannels(),
    listEpisodes({ active: true, limit: 200 }),
    uploadedCounts(),
    monthlyGenerationUsd(),
    monthlyActualCost(),
    scriptCostSince(utcMonthStart()),
    autopilotEpisodeIds(),
    getReport(),
    parkedEpisodes(),
  ]);
  const labels = new Map(channels.map((channel) => [channel.slug, channelLabel(channel)]));
  const active = unfinished.filter((episode) => !parked.dropped.has(episode.id));
  // 사람 차례(검토·고르기·업로드)이거나 실패해서 손봐야 하는 에피소드. 자동 운전이 만드는 중이거나 큐에서 기다리는 것은 사람 차례가 아니다.
  const mine = active.filter((episode) => workflow(episode).activity !== "busy" && !piloted.has(episode.id) && !parked.waiting.has(episode.id));

  const busy = active.filter((episode) => isBusy(episode) || piloted.has(episode.id)).length;
  const claudeUsd = actual ? actual.usd : calculated.total;

  return (
    <div className="wide">
      <AutoRefresh active={busy > 0} />
      <div className="page-title">
        <h1>대시보드</h1>
        <p>내가 볼 쇼츠와 채널별 진행 상황</p>
      </div>

      <div className="stats stats-4">
        <div className="stat">
          <span className="stat-label">내 차례</span>
          <strong className="stat-value">{mine.length}편</strong>
          <span className="muted small">검토·고르기·업로드</span>
        </div>
        <div className="stat">
          <span className="stat-label">자동 작업 중</span>
          <strong className="stat-value">{busy}편</strong>
          <span className="muted small">대본·장면·합성·업로드</span>
        </div>
        <Link href="/usage" className="stat stat-link">
          <span className="stat-label">이번 달 Gemini</span>
          <strong className="stat-value">{formatUsd(generation.usd)}</strong>
          <span className="muted small">장면·이미지 {generation.count}개 · 예상</span>
        </Link>
        <Link href="/usage" className="stat stat-link">
          <span className="stat-label">이번 달 Claude</span>
          <strong className="stat-value">{formatUsd(claudeUsd)}</strong>
          <span className="muted small">
            {actual ? `실제 청구 · ${formatDateTime(actual.fetchedAt)}` : `대본 계산값 ${calculated.runs}회`}
          </span>
        </Link>
      </div>

      {report ? (
        <Link href="/reports" className="stat stat-link report-link">
          <span className="stat-label">지난주 보고서</span>
          <strong>{report.summary?.headline ?? `조회수 ${report.channels.reduce((sum, channel) => sum + channel.gained, 0).toLocaleString("ko-KR")}회`}</strong>
        </Link>
      ) : null}

      <h2 className="list-title">채널</h2>
      <ul className="cards channel-cards">
        {channels.map((channel) => {
          const episodes = active.filter((episode) => episode.channel === channel.slug);
          const waiting = mine.filter((episode) => episode.channel === channel.slug).length;
          return (
            <li key={channel.slug}>
              <Link href={`/channels/${channel.slug}`} className="card channel-card">
                <div className="row between">
                  <strong className="card-title">{channelLabel(channel)}</strong>
                  <span className="badge">
                    {ROUTE_ICONS[channel.route]} {ROUTE_LABELS[channel.route]}
                  </span>
                </div>
                <dl className="channel-counts">
                  <div>
                    <dt>진행 중</dt>
                    <dd>{episodes.length}</dd>
                  </div>
                  <div className={waiting ? "accent" : undefined}>
                    <dt>내 차례</dt>
                    <dd>{waiting}</dd>
                  </div>
                  <div>
                    <dt>올림</dt>
                    <dd>{uploaded.get(channel.slug) ?? 0}</dd>
                  </div>
                </dl>
                {channel.autopilot.enabled ? <span className="badge badge-ready">자동 운전 · {channel.autopilot.everyDays}일마다</span> : null}
                {channel.youtubeChannelId ? null : <span className="badge badge-warn">자동 업로드 꺼짐 · 채널 ID 없음</span>}
              </Link>
            </li>
          );
        })}
      </ul>

      <h2 className="list-title">내 차례</h2>
      {mine.length ? (
        <EpisodeCards episodes={mine} channelLabels={labels} />
      ) : (
        <p className="empty muted">지금 검토하거나 고를 쇼츠가 없습니다.</p>
      )}
    </div>
  );
}
