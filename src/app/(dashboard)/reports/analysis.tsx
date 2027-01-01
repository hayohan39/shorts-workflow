import Link from "next/link";
import { formatDay, kstDayKey } from "@/lib/format";
import { audienceOf, byCategory, diagnose, MIN_VIEWS, type DayViews, type Diagnosis } from "@/pipeline/stats/insights";
import type { VideoStanding } from "@/pipeline/stats/report";
import { percent, reportsHref, SORTS, whole, type Sort, type View } from "./format";
import { VideoTitle } from "./video-title";
import { ViewsChart } from "./views-chart";

/** 하루 조회수 차트에 보일 날 수 */
const CHART_DAYS = 28;
const TONES: Record<Diagnosis["tone"], string> = { good: "badge badge-ready", bad: "badge badge-failed", plain: "badge" };

const ORDER: Record<Sort, (a: VideoStanding, b: VideoStanding) => number> = {
  views: (a, b) => b.views - a.views,
  watch: (a, b) => (b.avgViewPct ?? -1) - (a.avgViewPct ?? -1),
  recent: (a, b) => b.publishedAt.getTime() - a.publishedAt.getTime(),
};

function Ratio({ label, value }: { label: string; value: number }) {
  return (
    <div className="ratio">
      <span className="small muted">{label}</span>
      <span className="usage-num small">{percent(value)}</span>
      <span className="usage-meter" aria-hidden>
        <span style={{ width: `${Math.min(100, value)}%`, background: "var(--accent-strong)" }} />
      </span>
    </div>
  );
}

function VideoCard({ video }: { video: VideoStanding }) {
  const diagnosis = diagnose(video);
  const audience = audienceOf([video]);
  return (
    <li className="usage-row">
      <span className="usage-row-name">
        <VideoTitle video={video} />
      </span>
      <strong className="usage-num">{whole.format(video.views)}회</strong>
      <span className="usage-row-detail small muted">
        {formatDay(video.publishedAt)} 공개 · 좋아요 {whole.format(video.likes)} · 댓글 {whole.format(video.comments)}
        {video.avgViewSeconds ? ` · 평균 ${Math.round(video.avgViewSeconds)}초 시청` : ""}
        {video.category ? ` · ${video.category}` : ""}
      </span>
      {audience ? (
        <span className="usage-row-detail ratios">
          <Ratio label="멈춰서 본 비율" value={audience.stay} />
          <Ratio label="시청 비율" value={audience.watch} />
        </span>
      ) : null}
      <span className="usage-row-detail small">
        <span className={TONES[diagnosis.tone]}>{diagnosis.label}</span> <span className="muted">{diagnosis.hint}</span>
      </span>
    </li>
  );
}

/** 상세 분석: 하루 조회수, 쇼츠마다 어디서 떠났는지, 카테고리 비교. */
export function Analysis({ days, videos, view }: { days: DayViews[]; videos: VideoStanding[]; view: View }) {
  const sort = view.sort ?? "views";
  const categories = byCategory(videos);
  const top = categories[0]?.median || 1;
  return (
    <>
      <h3>하루 조회수</h3>
      {days.length > 1 ? (
        <ViewsChart
          days={days.slice(-CHART_DAYS).map((day) => ({ ...day, uploads: videos.filter((video) => kstDayKey(video.publishedAt) === day.day).map((video) => video.title) }))}
        />
      ) : (
        <p className="empty muted">하루 조회수는 이틀 넘게 모은 뒤부터 나옵니다.</p>
      )}

      <h3 id="videos">쇼츠별 분석</h3>
      <p className="small muted">
        <strong>멈춰서 본 비율</strong>은 화면에 뜬 것 중 넘기지 않고 본 비율이고(첫 장면의 힘), <strong>시청 비율</strong>은 그 사람들이 영상의 몇 %를
        봤는지입니다(이야기의 힘). 다시 보면 100%를 넘습니다. 조회 {MIN_VIEWS}회부터 판단합니다.
      </p>
      <nav className="usage-range" aria-label="정렬">
        {(Object.keys(SORTS) as Sort[]).map((key) => (
          <Link key={key} href={reportsHref({ ...view, sort: key }, "#videos")} className={key === sort ? "usage-range-on" : undefined} aria-current={key === sort ? "page" : undefined}>
            {SORTS[key]}
          </Link>
        ))}
      </nav>
      <ol className="usage-rows usage-top">
        {[...videos].sort(ORDER[sort]).map((video) => (
          <VideoCard key={video.episodeId} video={video} />
        ))}
      </ol>

      {categories.length ? (
        <>
          <h3>카테고리별 편당 조회수</h3>
          <ul className="usage-rows">
            {categories.map((category) => (
              <li key={category.name} className="usage-row">
                <span className="usage-row-name">
                  {category.name} <span className="muted small">{category.count}편</span>
                </span>
                <strong className="usage-num">{whole.format(category.median)}회</strong>
                <span className="usage-meter" aria-hidden>
                  <span style={{ width: `${(category.median / top) * 100}%`, background: "var(--accent-strong)" }} />
                </span>
              </li>
            ))}
          </ul>
          <p className="small muted">추천 기획안으로 만든 쇼츠의 가운데 값입니다. 편수가 적을 때는 참고만 하세요.</p>
        </>
      ) : null}
    </>
  );
}
