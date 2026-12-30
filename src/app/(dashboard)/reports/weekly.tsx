import Link from "next/link";
import { formatDay } from "@/lib/format";
import { formatUsd } from "@/pipeline/script/pricing";
import type { ReportChannel, ReportNote, ReportVideo, WeeklyReport } from "@/pipeline/stats/report";
import { percent, reportsHref, signed, weekLabel, whole, type View } from "./format";
import { VideoTitle } from "./video-title";

function Note({ note }: { note: ReportNote }) {
  return (
    <>
      <strong className="report-headline">{note.headline}</strong>
      <ul className="report-points">
        {note.points.map((point) => (
          <li key={point}>{point}</li>
        ))}
      </ul>
      {note.next.length ? (
        <>
          <span className="stat-label">다음 주에 해 볼 것</span>
          <ul className="report-points">
            {note.next.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </>
      ) : null}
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
        {formatDay(new Date(video.publishedAt))} 공개 · {video.isNew ? "" : `지난 쇼츠, 모두 ${whole.format(video.views)}회 · `}
        좋아요 {whole.format(video.likes)} · 댓글 {whole.format(video.comments)}
        {video.avgViewPct === null ? "" : ` · 평균 ${percent(video.avgViewPct)} 시청`}
      </span>
    </li>
  );
}

const facts = (channel: ReportChannel) =>
  [
    `조회 ${signed(channel.gained)}${channel.previousGained === null ? "" : `(지난주 ${signed(channel.previousGained)})`}`,
    `올린 쇼츠 ${channel.videos.filter((video) => video.isNew).length}편`,
    ...(channel.subscribersGained === null ? [] : [`구독자 ${signed(channel.subscribersGained)}`]),
    `비용 ${formatUsd(channel.usd)}`,
    ...(channel.failedRuns ? [`자동 제작 ${channel.failedRuns}번 멈춤`] : []),
  ].join(" · ");

/** 주간 보고서. view.channel 이 있으면 그 채널 것만, 없으면 전체 해설과 채널별 한 줄. */
export function Weekly({ report, weeks, view }: { report: WeeklyReport | null; weeks: string[]; view: View }) {
  if (!report) return <p className="empty muted">매주 월요일 아침에 지난주(월~일) 보고서가 여기에 올라옵니다.</p>;
  const { summary } = report;
  const channel = report.channels.find((item) => item.slug === view.channel);
  const own = summary?.channels?.find((item) => item.slug === view.channel);
  const note = view.channel ? (own ?? summary) : summary;
  return (
    <>
      {weeks.length > 1 ? (
        <nav className="usage-range report-weeks" aria-label="주">
          {weeks.map((week) => (
            <Link
              key={week}
              href={reportsHref({ ...view, week }, "#weekly")}
              className={week === report.weekStart ? "usage-range-on" : undefined}
              aria-current={week === report.weekStart ? "page" : undefined}
            >
              {weekLabel(week)}
            </Link>
          ))}
        </nav>
      ) : null}
      {view.channel && !channel ? (
        <p className="empty muted">{weekLabel(report.weekStart)} 주에는 이 채널의 기록이 없습니다.</p>
      ) : (
        <>
          <section className="usage-hero">
            <span className="stat-label">
              {weekLabel(report.weekStart)}
              {view.channel && !own && summary ? " · 모든 채널을 함께 쓴 해설" : ""}
            </span>
            {note ? <Note note={note} /> : <span className="small muted">해설은 만들지 못해 숫자만 보여 줍니다.</span>}
            {channel ? <span className="small muted">{facts(channel)}</span> : null}
            {channel?.partial ? <span className="small muted">수집을 시작하기 전에 올린 쇼츠의 증가분은 빠져 있습니다.</span> : null}
          </section>
          {channel ? (
            channel.videos.length ? (
              <ul className="usage-rows">
                {channel.videos.map((video) => (
                  <VideoRow key={video.episodeId} video={video} />
                ))}
              </ul>
            ) : null
          ) : (
            <ul className="usage-rows">
              {report.channels.map((item) => (
                <li key={item.slug} className="usage-row">
                  <span className="usage-row-name">
                    <Link href={reportsHref({ ...view, channel: item.slug }, "#weekly")}>{item.label}</Link>
                  </span>
                  <strong className="usage-num">{signed(item.gained)}회</strong>
                  <span className="usage-row-detail small muted">
                    {summary?.channels?.find((entry) => entry.slug === item.slug)?.headline ?? facts(item)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}
