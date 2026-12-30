import { formatUsd } from "@/pipeline/script/pricing";
import type { Audience, Window } from "@/pipeline/stats/insights";
import { percent, signed, whole } from "./format";

function Tile({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <strong className="stat-value">{value}</strong>
      <span className="small muted">{note}</span>
    </div>
  );
}

function change({ value, days, previous }: Window): string {
  if (previous === null) return days < 7 ? `아직 ${days}일치 기록` : "비교할 앞 7일 기록이 없음";
  if (!previous) return "앞 7일은 0회";
  return `앞 7일보다 ${signed(Math.round((value / previous - 1) * 100))}%`;
}

/** 요약: 최근 7일. audience 는 최근 4주에 올린 쇼츠를 합친 것. */
export function Kpis({
  views,
  audience,
  subscribers,
  uploads,
  usd,
}: {
  views: Window;
  audience: Audience | null;
  subscribers: { now: number; change: number | null } | null;
  uploads: number;
  usd: number;
}) {
  return (
    <div className="stats stats-4">
      <Tile label="조회수" value={whole.format(views.value)} note={change(views)} />
      <Tile
        label="평균 시청 비율"
        value={audience ? percent(audience.watch) : "-"}
        note={audience ? `멈춰서 본 비율 ${percent(audience.stay)}` : "아직 집계 전"}
      />
      <Tile
        label="구독자"
        value={subscribers ? whole.format(subscribers.now) : "-"}
        note={!subscribers || subscribers.change === null ? "비교할 기록 없음" : subscribers.change ? `최근 ${signed(subscribers.change)}명` : "최근 변화 없음"}
      />
      <Tile label="올린 쇼츠" value={`${uploads}편`} note={`비용 ${formatUsd(usd)}`} />
    </div>
  );
}
