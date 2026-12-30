import Link from "next/link";
import { requireSession } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import { dispatchAvailability } from "@/lib/github";
import { channelLabel, listChannels } from "@/pipeline/channels";
import { audienceOf, costByChannel, lastWeek, subscribersByChannel, viewsByChannel } from "@/pipeline/stats/insights";
import { collectStatus, getReport, listReportWeeks, videoStandings } from "@/pipeline/stats/report";
import { Analysis } from "./analysis";
import { CollectButton } from "./collect-button";
import { percent, reportsHref, SORTS, whole, type Sort, type View } from "./format";
import { Kpis } from "./kpis";
import { Weekly } from "./weekly";

export const dynamic = "force-dynamic";

const DAY_MS = 86_400_000;
/** 렌더 중에 Date.now() 를 직접 부르지 않게(react-hooks/purity) 모듈 함수로 둔다. */
const clock = () => Date.now();
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

/** 성과: 채널 탭마다 요약 → 주간 보고서 → 상세 분석. 전체 탭은 채널끼리 견준다. */
export default async function ReportsPage({ searchParams }: PageProps<"/reports">) {
  await requireSession();
  const now = clock();
  const [params, weeks, standings, status, channels, views, subscribers, costs] = await Promise.all([
    searchParams,
    listReportWeeks(),
    videoStandings(),
    collectStatus(),
    listChannels(),
    viewsByChannel(),
    subscribersByChannel(),
    costByChannel(),
  ]);
  const shown = channels.filter((channel) => standings.some((video) => video.channel === channel.slug));
  const current = shown.find((channel) => channel.slug === params.channel) ?? null;
  const report = await getReport(weeks.find((week) => week === params.week));
  const view: View = {
    channel: current?.slug ?? null,
    week: report && report.weekStart !== weeks[0] ? report.weekStart : undefined,
    sort: typeof params.sort === "string" && params.sort in SORTS ? (params.sort as Sort) : undefined,
  };

  const rows = shown.map((channel) => {
    const videos = standings.filter((video) => video.channel === channel.slug);
    const since = (days: number) => videos.filter((video) => now - video.publishedAt.getTime() < days * DAY_MS);
    return {
      channel,
      videos,
      days: views.get(channel.slug) ?? [],
      views: lastWeek(views.get(channel.slug) ?? []),
      audience: audienceOf(since(28)),
      subscribers: subscribers.get(channel.slug) ?? null,
      uploads: since(7).length,
      usd: costs.get(channel.slug) ?? 0,
    };
  });
  const row = rows.find((item) => item.channel === current);
  const most = Math.max(1, ...rows.map((item) => item.views.value));
  const notes = status.filter((item) => item.note);

  return (
    <>
      <h1 className="page-head">성과</h1>
      {shown.length ? (
        <nav className="subtabs" aria-label="채널">
          {[null, ...shown].map((channel) => (
            <Link
              key={channel?.slug ?? "all"}
              href={reportsHref({ channel: channel?.slug ?? null, week: view.week })}
              className={channel === current ? "subtab subtab-active" : "subtab"}
              aria-current={channel === current ? "page" : undefined}
            >
              {channel ? channelLabel(channel) : "전체"}
            </Link>
          ))}
        </nav>
      ) : (
        <p className="empty muted">아직 수집한 기록이 없습니다.</p>
      )}

      {row ? (
        <>
          <h2>최근 7일 요약</h2>
          <Kpis {...row} />
        </>
      ) : shown.length ? (
        <>
          <h2>최근 7일 요약</h2>
          <Kpis
            views={{
              value: sum(rows.map((item) => item.views.value)),
              days: Math.max(...rows.map((item) => item.views.days)),
              previous: rows.every((item) => item.views.previous !== null) ? sum(rows.map((item) => item.views.previous!)) : null,
            }}
            audience={audienceOf(standings.filter((video) => now - video.publishedAt.getTime() < 28 * DAY_MS))}
            subscribers={{
              now: sum(rows.map((item) => item.subscribers?.now ?? 0)),
              change: rows.some((item) => item.subscribers?.change != null) ? sum(rows.map((item) => item.subscribers?.change ?? 0)) : null,
            }}
            uploads={sum(rows.map((item) => item.uploads))}
            usd={sum(rows.map((item) => item.usd))}
          />
          <h3>채널 비교</h3>
          <ul className="usage-rows">
            {rows.map((item) => (
              <li key={item.channel.slug} className="usage-row">
                <span className="usage-row-name">
                  <Link href={reportsHref({ channel: item.channel.slug, week: view.week })}>{channelLabel(item.channel)}</Link>
                </span>
                <strong className="usage-num">{whole.format(item.views.value)}회</strong>
                <span className="usage-row-detail small muted">
                  {item.audience ? `멈춰서 본 비율 ${percent(item.audience.stay)} · 시청 비율 ${percent(item.audience.watch)} · ` : ""}
                  올린 쇼츠 {item.uploads}편
                </span>
                <span className="usage-meter" aria-hidden>
                  <span style={{ width: `${(item.views.value / most) * 100}%`, background: "var(--accent-strong)" }} />
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      <h2 id="weekly">주간 보고서</h2>
      <Weekly report={report} weeks={weeks} view={view} />

      {row ? (
        <>
          <h2>상세 분석</h2>
          <Analysis days={row.days} videos={row.videos} view={view} />
        </>
      ) : null}

      <details className="manual" open={notes.length > 0}>
        <summary>수집 상태{notes.length ? " · 확인할 것 있음" : ""}</summary>
        <p className="small muted">매일 아침 유튜브에서 가져옵니다. 멈춰서 본 비율과 시청 비율은 유튜브 집계가 이삼일 늦게 나옵니다.</p>
        <ul className="small usage-notes">
          {status.map((item) => (
            <li key={item.label}>
              {item.label}: {item.at ? `${formatDateTime(item.at)} 수집` : "아직 수집하지 못함"}
              {item.note ? <p className="callout warn-box prewrap">{item.note}</p> : null}
            </li>
          ))}
        </ul>
        <CollectButton disabled={!dispatchAvailability().ok} />
      </details>
    </>
  );
}
