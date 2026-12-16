"use client";

import { useState } from "react";

export interface ChartGroup {
  id: string;
  label: string;
  /** 1부터. CSS 의 --series-N 색 */
  slot: number;
}

export interface ChartDay {
  day: string;
  usd: number;
  groups: Partial<Record<string, number>>;
}

const usd = (value: number) => (value > 0 && value < 0.01 ? "$0.01 미만" : `$${value.toFixed(2)}`);
const shortDay = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;
const longDay = (day: string) => `${Number(day.slice(5, 7))}월 ${Number(day.slice(8, 10))}일`;

/** 보기 좋은 눈금 최댓값(1·2·5 단위). */
function niceMax(value: number): number {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  return ([1, 2, 2.5, 5, 10].find((step) => step * power >= value) ?? 10) * power;
}

/** 하루 비용 막대(작업 갈래별로 쌓음). 막대를 누르거나 올리면 그날 내역이 위에 나온다. */
export function DailyChart({ days, groups }: { days: ChartDay[]; groups: ChartGroup[] }) {
  const [selected, setSelected] = useState<string | null>(null);
  const max = niceMax(Math.max(0, ...days.map((day) => day.usd)));
  const picked = days.find((day) => day.day === selected) ?? null;
  const total = days.reduce((sum, day) => sum + day.usd, 0);
  const active = days.filter((day) => day.usd > 0).length;
  const labelEvery = Math.max(1, Math.ceil(days.length / 6));

  return (
    <div className="usage-chart">
      <div className="usage-readout" aria-live="polite">
        {picked ? (
          <>
            <div className="usage-readout-head">
              <strong>{longDay(picked.day)}</strong>
              <strong className="usage-num">{usd(picked.usd)}</strong>
            </div>
            <ul className="usage-readout-list">
              {groups
                .filter((group) => (picked.groups[group.id] ?? 0) > 0)
                .map((group) => (
                  <li key={group.id}>
                    <span className="usage-swatch" style={{ background: `var(--series-${group.slot})` }} />
                    {group.label} <span className="usage-num">{usd(picked.groups[group.id] ?? 0)}</span>
                  </li>
                ))}
              {picked.usd === 0 ? <li className="muted">사용 없음</li> : null}
            </ul>
          </>
        ) : (
          <div className="usage-readout-head muted small">
            <span>
              {days.length}일 중 {active}일 사용 · 하루 평균 {usd(active ? total / active : 0)}
            </span>
            <span>막대를 누르면 그날 내역</span>
          </div>
        )}
      </div>

      <div className="usage-plot" onMouseLeave={() => setSelected(null)}>
        <div className="usage-grid" aria-hidden>
          <span style={{ bottom: "100%" }}>{usd(max)}</span>
          <span style={{ bottom: "50%" }}>{usd(max / 2)}</span>
          <span style={{ bottom: "0%" }} />
        </div>
        <div className="usage-bars">
          {days.map((day) => (
            <button
              key={day.day}
              type="button"
              className={day.day === selected ? "usage-col usage-col-on" : "usage-col"}
              aria-label={`${day.day} ${usd(day.usd)}`}
              aria-pressed={day.day === selected}
              onMouseEnter={() => setSelected(day.day)}
              onFocus={() => setSelected(day.day)}
              onClick={() => setSelected(day.day)}
            >
              <span className="usage-stack" style={{ height: `${(day.usd / max) * 100}%` }}>
                {groups
                  .filter((group) => (day.groups[group.id] ?? 0) > 0)
                  .map((group) => (
                    <span
                      key={group.id}
                      className="usage-seg"
                      style={{
                        // 비율의 합이 1 이 되게(합이 1 보다 작으면 남는 칸을 다 채우지 않는다).
                        flexGrow: (day.groups[group.id] ?? 0) / day.usd,
                        background: `var(--series-${group.slot})`,
                      }}
                    />
                  ))}
              </span>
            </button>
          ))}
        </div>
      </div>
      <div className="usage-axis" aria-hidden>
        {days.map((day, index) => (
          <span key={day.day}>{index % labelEvery === 0 || index === days.length - 1 ? shortDay(day.day) : ""}</span>
        ))}
      </div>
    </div>
  );
}
