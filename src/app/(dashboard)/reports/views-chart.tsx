"use client";

import { useState } from "react";

const whole = new Intl.NumberFormat("ko-KR");
const shortDay = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;

/** 보기 좋은 눈금 최댓값(1·2·5 단위). */
function niceMax(value: number): number {
  const power = 10 ** Math.floor(Math.log10(Math.max(value, 1)));
  return Math.max(4, ([1, 2, 5, 10].find((step) => step * power >= value) ?? 10) * power);
}

/** 하루에 늘어난 조회수 막대. 올린 날에는 아래에 점을 찍는다. 막대를 누르거나 올리면 그날 내용이 위에 나온다. */
export function ViewsChart({ days }: { days: { day: string; views: number; uploads: string[] }[] }) {
  const [selected, setSelected] = useState<string | null>(null);
  const max = niceMax(Math.max(...days.map((day) => day.views)));
  const picked = days.find((day) => day.day === selected);
  const labelEvery = Math.max(1, Math.ceil(days.length / 6));
  return (
    <div className="usage-chart">
      <div className="usage-readout" aria-live="polite">
        {picked ? (
          <>
            <div className="usage-readout-head">
              <strong>{shortDay(picked.day)}</strong>
              <strong className="usage-num">{whole.format(picked.views)}회</strong>
            </div>
            <p className="small muted views-uploads">{picked.uploads.length ? `올린 쇼츠: ${picked.uploads.join(", ")}` : "올린 쇼츠 없음"}</p>
          </>
        ) : (
          <div className="usage-readout-head muted small">
            <span>하루 평균 {whole.format(Math.round(days.reduce((sum, day) => sum + day.views, 0) / days.length))}회</span>
            <span>점은 쇼츠를 올린 날 · 막대를 누르면 그날 내용</span>
          </div>
        )}
      </div>
      <div className="usage-plot" onMouseLeave={() => setSelected(null)}>
        <div className="usage-grid" aria-hidden>
          <span style={{ bottom: "100%" }}>{whole.format(max)}</span>
          <span style={{ bottom: "50%" }}>{whole.format(max / 2)}</span>
          <span style={{ bottom: "0%" }} />
        </div>
        <div className="usage-bars">
          {days.map((day) => (
            <button
              key={day.day}
              type="button"
              className={day.day === selected ? "usage-col usage-col-on" : "usage-col"}
              aria-label={`${day.day} ${whole.format(day.views)}회`}
              aria-pressed={day.day === selected}
              onMouseEnter={() => setSelected(day.day)}
              onFocus={() => setSelected(day.day)}
              onClick={() => setSelected(day.day)}
            >
              <span className="views-bar" style={{ height: `${(day.views / max) * 100}%` }} />
            </button>
          ))}
        </div>
      </div>
      <div className="usage-axis" aria-hidden>
        {days.map((day, index) => (
          <span key={day.day} className="views-tick">
            <i className={day.uploads.length ? "views-dot" : "views-dot views-dot-none"} />
            {index % labelEvery === 0 ? shortDay(day.day) : ""}
          </span>
        ))}
      </div>
    </div>
  );
}
