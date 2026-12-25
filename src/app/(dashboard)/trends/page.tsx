import { requireSession } from "@/lib/auth";
import { formatDateTime, formatDay } from "@/lib/format";
import { dispatchAvailability } from "@/lib/github";
import { channelLabel, listChannels, TREND_KEYWORDS_MAX, type Channel } from "@/pipeline/channels";
import { keywordStats, risingSearches, SOURCE_NAMES, sourceStatus, trendVideos } from "@/pipeline/trends/store";
import { watchUrl } from "@/pipeline/youtube/links";
import { CollectTrendsButton, TrendKeywordsForm } from "./trend-forms";

export const dynamic = "force-dynamic";

const whole = new Intl.NumberFormat("ko-KR");
/** 급상승 검색어를 최근 몇 시간까지 보일지 */
const RISING_HOURS = 24;

async function ChannelTrends({ channel }: { channel: Channel }) {
  const [keywords, videos] = await Promise.all([keywordStats(channel.slug), trendVideos(channel.slug, 10)]);
  return (
    <section>
      <h2>{channelLabel(channel)}</h2>
      {videos.length ? (
        <>
          <h3>요즘 많이 본 쇼츠</h3>
          <ul className="usage-rows">
            {videos.map((video) => (
              <li key={video.videoId} className="usage-row">
                <span className="usage-row-name">
                  <a href={watchUrl(video.videoId)} target="_blank" rel="noreferrer">
                    {video.title}
                  </a>
                </span>
                <strong className="usage-num">{whole.format(video.views)}회</strong>
                <span className="usage-row-detail small muted">{formatDay(video.publishedAt)} 공개</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {keywords.length ? (
        <>
          <h3>네이버 검색어</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>검색어</th>
                  <th className="usage-td-num">한 달 검색</th>
                  <th className="usage-td-num">지난주 변화</th>
                </tr>
              </thead>
              <tbody>
                {keywords.map((item) => (
                  <tr key={item.keyword}>
                    <td>{item.watched ? <strong>{item.keyword}</strong> : item.keyword}</td>
                    <td className="usage-td-num">{item.monthlySearches === null ? "-" : whole.format(item.monthlySearches)}</td>
                    <td className="usage-td-num">{item.changePct === null ? "-" : `${item.changePct > 0 ? "+" : ""}${item.changePct}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="small muted">굵은 글씨가 지켜보는 검색어이고 나머지는 네이버가 알려 준 연관 검색어입니다. 변화는 그 앞 4주 평균과 비교한 값입니다.</p>
        </>
      ) : null}
      {videos.length || keywords.length ? null : <p className="empty muted">아직 모은 것이 없습니다.</p>}
      <details className="manual">
        <summary>지켜볼 검색어 바꾸기</summary>
        <TrendKeywordsForm slug={channel.slug} keywords={channel.trendKeywords} max={TREND_KEYWORDS_MAX} />
      </details>
    </section>
  );
}

/** 트렌드: 급상승 검색어와 채널 분야의 인기 쇼츠·검색어. 주제 추천에도 참고로 들어간다. */
export default async function TrendsPage() {
  await requireSession();
  const [rising, channels, status] = await Promise.all([risingSearches(RISING_HOURS, 30), listChannels(), sourceStatus()]);
  return (
    <>
      <h1 className="page-head">트렌드</h1>
      <p className="small muted">모아 둔 자료는 채널마다 새 주제를 추천받을 때 참고로 함께 넘깁니다.</p>

      <h2>급상승 검색어</h2>
      {rising.length ? (
        <ol className="usage-rows usage-top">
          {rising.map((item) => (
            <li key={item.keyword} className="usage-row">
              <span className="usage-row-name">
                <strong>{item.keyword}</strong>
              </span>
              <span className="usage-num">{whole.format(item.traffic)}회 이상</span>
              {item.newsTitle ? (
                <span className="usage-row-detail small muted">
                  {item.newsUrl ? (
                    <a href={item.newsUrl} target="_blank" rel="noreferrer">
                      {item.newsTitle}
                    </a>
                  ) : (
                    item.newsTitle
                  )}
                </span>
              ) : null}
            </li>
          ))}
        </ol>
      ) : (
        <p className="empty muted">최근 {RISING_HOURS}시간 안에 모은 검색어가 없습니다.</p>
      )}

      {channels
        .filter((channel) => channel.route !== "music")
        .map((channel) => (
          <ChannelTrends key={channel.slug} channel={channel} />
        ))}

      <h2>수집 상태</h2>
      <p className="small muted">급상승 검색어는 4시간마다, 나머지는 하루 한 번 모읍니다.</p>
      <ul className="small usage-notes">
        {status.map((item) => (
          <li key={item.source}>
            {SOURCE_NAMES[item.source]}: {item.at ? `${formatDateTime(item.at)} 수집` : "아직 모으지 못함"}
            {item.note ? <p className="callout warn-box prewrap">{item.note}</p> : null}
          </li>
        ))}
      </ul>
      <CollectTrendsButton disabled={!dispatchAvailability().ok} />
    </>
  );
}
