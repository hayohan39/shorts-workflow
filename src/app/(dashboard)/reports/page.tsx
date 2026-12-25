import Link from "next/link";
import { requireSession } from "@/lib/auth";
import { formatDateTime, formatDay } from "@/lib/format";
import { dispatchAvailability } from "@/lib/github";
import { channelLabel, listChannels } from "@/pipeline/channels";
import { formatUsd } from "@/pipeline/script/pricing";
import { addDays, collectStatus, getReport, listReportWeeks, videoStandings, type ReportChannel, type ReportVideo } from "@/pipeline/stats/report";
import { watchUrl } from "@/pipeline/youtube/links";
import { CollectButton } from "./collect-button";

export const dynamic = "force-dynamic";

const whole = new Intl.NumberFormat("ko-KR");
const signed = (value: number) => `${value > 0 ? "+" : ""}${whole.format(value)}`;
const shortDay = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;
const weekLabel = (week: string) => `${shortDay(week)}~${shortDay(addDays(week, 6))}`;

type Counts = Pick<ReportVideo, "likes" | "comments" | "avgViewPct">;

function detail({ likes, comments, avgViewPct }: Counts): string {
  return [`좋아요 ${whole.format(likes)}`, `댓글 ${whole.format(comments)}`, ...(avgViewPct === null ? [] : [`평균 ${Math.round(avgViewPct)}% 시청`])].join(" · ");
}

function VideoTitle({ video }: { video: { episodeId: number; videoId: string; title: string } }) {
  return (
    <>
      <Link href={`/episodes/${video.episodeId}`}>{video.title}</Link>{" "}
      <a href={watchUrl(video.videoId)} target="_blank" rel="noreferrer" className="small nowrap">
        영상 보기
      </a>
    </>
  );
}

function VideoRow({ video }: { video: ReportVideo }) {
  return (
    <li className="usage-row">
      <span className="usage-row-name">
        <VideoTitle video={video} />
      </span>
      <strong className="usage-num">{video.isNew ? `${whole.format(video.views)}회` : `${signed(video.gained ?? 0)}회`}</strong>
      <span className="usage-row-detail small muted">
        {formatDay(new Date(video.publishedAt))} 공개 · {video.isNew ? "" : `모두 ${whole.format(video.views)}회 · `}
        {detail(video)}
      </span>
    </li>
  );
}

function ChannelReport({ channel }: { channel: ReportChannel }) {
  const fresh = channel.videos.filter((video) => video.isNew);
  const old = channel.videos.filter((video) => !video.isNew);
  return (
    <section>
      <h2>{channel.label}</h2>
      <div className="stats">
        <div className="stat">
          <span className="stat-label">늘어난 조회수</span>
          <strong className="stat-value">{whole.format(channel.gained)}</strong>
          <span className="small muted">
            {channel.partial ? "지난 쇼츠는 기록 전이라 빠짐" : channel.previousGained === null ? "비교할 기록 없음" : `지난주 ${whole.format(channel.previousGained)}`}
          </span>
        </div>
        <div className="stat">
          <span className="stat-label">올린 쇼츠</span>
          <strong className="stat-value">{fresh.length}편</strong>
          <span className="small muted">
            비용 {formatUsd(channel.usd)}
            {channel.failedRuns ? ` · 자동 제작 ${channel.failedRuns}번 멈춤` : ""}
          </span>
        </div>
        <div className="stat">
          <span className="stat-label">구독자</span>
          <strong className="stat-value">{channel.subscribers === null ? "-" : whole.format(channel.subscribers)}</strong>
          <span className="small muted">{channel.subscribersGained === null ? "비교할 기록 없음" : `이번 주 ${signed(channel.subscribersGained)}`}</span>
        </div>
      </div>
      <h3>이번 주에 올린 쇼츠</h3>
      {fresh.length ? (
        <ul className="usage-rows">
          {fresh.map((video) => (
            <VideoRow key={video.episodeId} video={video} />
          ))}
        </ul>
      ) : (
        <p className="empty muted">이번 주에 올린 쇼츠가 없습니다.</p>
      )}
      {old.length ? (
        <>
          <h3>이번 주에 많이 본 지난 쇼츠</h3>
          <ul className="usage-rows">
            {old.map((video) => (
              <VideoRow key={video.episodeId} video={video} />
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

/** 성과: 주간 보고서와 모든 쇼츠의 조회수. */
export default async function ReportsPage({ searchParams }: PageProps<"/reports">) {
  await requireSession();
  const [weeks, standings, status, channels] = await Promise.all([listReportWeeks(), videoStandings(), collectStatus(), listChannels()]);
  const wanted = (await searchParams).week;
  const report = await getReport(weeks.find((week) => week === wanted));
  const labels = new Map(channels.map((channel) => [channel.slug, channelLabel(channel)]));
  const top = standings[0]?.views || 1;

  return (
    <>
      <h1 className="page-head">성과</h1>
      {weeks.length > 1 ? (
        <nav className="usage-range report-weeks" aria-label="주">
          {weeks.map((week) => (
            <Link
              key={week}
              href={`/reports?week=${week}`}
              className={week === report?.weekStart ? "usage-range-on" : undefined}
              aria-current={week === report?.weekStart ? "page" : undefined}
            >
              {weekLabel(week)}
            </Link>
          ))}
        </nav>
      ) : null}

      {report ? (
        <>
          <section className="usage-hero">
            <span className="stat-label">{weekLabel(report.weekStart)} 주간 보고서</span>
            {report.summary ? (
              <>
                <strong className="report-headline">{report.summary.headline}</strong>
                <ul className="report-points">
                  {report.summary.points.map((point) => (
                    <li key={point}>{point}</li>
                  ))}
                </ul>
                {report.summary.next.length ? (
                  <>
                    <span className="stat-label">다음 주에 해 볼 것</span>
                    <ul className="report-points">
                      {report.summary.next.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </>
                ) : null}
              </>
            ) : (
              <span className="small muted">{report.channels.length ? "해설은 만들지 못해 숫자만 보여 줍니다." : "이 주에는 볼 쇼츠가 없습니다."}</span>
            )}
          </section>
          {report.channels.map((channel) => (
            <ChannelReport key={channel.slug} channel={channel} />
          ))}
        </>
      ) : (
        <p className="empty muted">매주 월요일 아침에 지난주(월~일) 보고서가 여기에 올라옵니다.</p>
      )}

      <h2>모든 쇼츠 조회수</h2>
      {standings.length ? (
        <ol className="usage-rows usage-top">
          {standings.map((video) => (
            <li key={video.episodeId} className="usage-row">
              <span className="usage-row-name">
                <VideoTitle video={video} />
              </span>
              <strong className="usage-num">{whole.format(video.views)}회</strong>
              <span className="usage-row-detail small muted">
                {labels.get(video.channel)} · {formatDay(video.publishedAt)} 공개 · {detail(video)}
              </span>
              <span className="usage-meter" aria-hidden>
                <span style={{ width: `${(video.views / top) * 100}%`, background: "var(--accent-strong)" }} />
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="empty muted">아직 수집한 기록이 없습니다.</p>
      )}

      <h2>수집 상태</h2>
      <p className="small muted">매일 새벽 3시쯤 유튜브에서 가져옵니다. 유튜브의 시청 비율은 하루 이틀 늦게 나옵니다.</p>
      {status.length ? (
        <ul className="small usage-notes">
          {status.map((item) => (
            <li key={item.label}>
              {item.label}: {item.at ? `${formatDateTime(item.at)} 수집` : "아직 수집하지 못함"}
              {item.note ? <p className="callout warn-box prewrap">{item.note}</p> : null}
            </li>
          ))}
        </ul>
      ) : null}
      <CollectButton disabled={!dispatchAvailability().ok} />
    </>
  );
}
