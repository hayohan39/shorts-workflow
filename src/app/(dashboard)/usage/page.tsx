import Link from "next/link";
import { requireSession } from "@/lib/auth";
import { formatUsd } from "@/pipeline/script/pricing";
import { googleCharsThisMonth } from "@/pipeline/steps/voice";
import { groupOf, KIND_LABELS, parseRange, USAGE_GROUPS, USAGE_RANGES, usageReport, type KindUsage } from "@/pipeline/usage";
import { GOOGLE_FREE_CHARS } from "@/pipeline/voices";
import { DailyChart } from "./daily-chart";

export const dynamic = "force-dynamic";

const compact = new Intl.NumberFormat("ko-KR", { notation: "compact", maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat("ko-KR");
const tokens = (value: number) => (value ? compact.format(value) : "0");
const pct = (part: number, total: number) => (total > 0 ? Math.round((part / total) * 100) : 0);

/** 생성물 양: 토큰이 아니라 초·장·글자로 세는 작업. */
function unitsLabel(kind: KindUsage): string | null {
  if (kind.kind === "scene_video") return `${whole.format(kind.units)}초`;
  if (kind.kind === "scene_image" || kind.kind === "music_image") return `${whole.format(kind.units)}장`;
  if (kind.kind === "narration") return `${whole.format(kind.units)}자`;
  return null;
}

const slotOf = (kind: KindUsage["kind"]) => {
  const group = groupOf(kind);
  return group ? USAGE_GROUPS.findIndex((item) => item.id === group) + 1 : null;
};

/** 사용량 통계: 예상 비용·토큰·생성량을 기간별로. */
export default async function UsagePage({ searchParams }: PageProps<"/usage">) {
  await requireSession();
  const range = parseRange((await searchParams).range);
  const [report, ttsChars] = await Promise.all([usageReport(range), googleCharsThisMonth()]);
  const { totals } = report;
  const groups = USAGE_GROUPS.map((group, index) => ({
    id: group.id,
    label: group.label,
    slot: index + 1,
    usd: report.kinds
      .filter((kind) => (group.kinds as readonly string[]).includes(kind.kind))
      .reduce((sum, kind) => sum + kind.usd, 0),
  }));
  const untracked = report.kinds.some((kind) => kind.untracked > 0);
  const maxChannel = Math.max(0, ...report.channels.map((channel) => channel.usd));
  const rangeLabel = USAGE_RANGES.find((item) => item.id === range)!.label;
  const claudeModels = report.models.filter((model) => model.provider === "anthropic");

  return (
    <>
      <h1 className="page-head">사용량</h1>
      <nav className="usage-range" aria-label="기간">
        {USAGE_RANGES.map((item) => (
          <Link
            key={item.id}
            href={item.id === "month" ? "/usage" : `/usage?range=${item.id}`}
            className={item.id === range ? "usage-range-on" : undefined}
            aria-current={item.id === range ? "page" : undefined}
          >
            {item.label}
          </Link>
        ))}
      </nav>

      <section className="usage-hero">
        <span className="stat-label">
          {rangeLabel} 예상 비용{report.since ? ` · ${report.since.slice(5).replace("-", "/")}부터` : ""}
        </span>
        <strong className="usage-hero-value">{formatUsd(totals.usd)}</strong>
        <span className="small muted">
          Claude {formatUsd(totals.claudeUsd)} · Gemini {formatUsd(totals.geminiUsd)} · 호출 {whole.format(totals.calls)}회
        </span>
        {totals.usd > 0 ? (
          <>
            <div className="usage-share" role="img" aria-label="작업별 비용 비율">
              {groups
                .filter((group) => group.usd > 0)
                .map((group) => (
                  <span key={group.id} style={{ flexGrow: group.usd / totals.usd, background: `var(--series-${group.slot})` }} />
                ))}
            </div>
            <ul className="usage-legend">
              {groups
                .filter((group) => group.usd > 0)
                .map((group) => (
                  <li key={group.id}>
                    <span className="usage-swatch" style={{ background: `var(--series-${group.slot})` }} />
                    {group.label} <strong className="usage-num">{formatUsd(group.usd)}</strong>
                    <span className="muted"> {pct(group.usd, totals.usd)}%</span>
                  </li>
                ))}
            </ul>
          </>
        ) : null}
      </section>

      <div className="stats">
        <div className="stat">
          <span className="stat-label">Claude 토큰</span>
          <strong className="stat-value">{tokens(totals.inputTokens + totals.outputTokens)}</strong>
          <span className="small muted">
            입력 {tokens(totals.inputTokens)} · 출력 {tokens(totals.outputTokens)}
            {totals.webSearches ? ` · 웹 검색 ${whole.format(totals.webSearches)}회` : ""}
          </span>
        </div>
        <div className="stat">
          <span className="stat-label">Gemini 생성</span>
          <strong className="stat-value">{whole.format(totals.videoSeconds)}초</strong>
          <span className="small muted">영상 · 이미지 {whole.format(totals.images)}장</span>
        </div>
        <div className="stat">
          <span className="stat-label">내레이션</span>
          <strong className="stat-value">{whole.format(totals.narrationChars)}자</strong>
          <span className="small muted">
            이번 달 무료 한도 {pct(ttsChars, GOOGLE_FREE_CHARS)}% ({compact.format(ttsChars)}/{compact.format(GOOGLE_FREE_CHARS)})
          </span>
        </div>
      </div>

      <h2>날짜별 비용</h2>
      {totals.usd > 0 ? (
        <DailyChart days={report.days} groups={groups.map(({ id, label, slot }) => ({ id, label, slot }))} />
      ) : (
        <p className="empty muted">이 기간에는 기록이 없습니다.</p>
      )}

      <h2>작업별</h2>
      {report.kinds.length ? (
        <ul className="usage-rows">
          {report.kinds.map((kind) => {
            const slot = slotOf(kind.kind);
            const units = unitsLabel(kind);
            return (
              <li key={kind.kind} className="usage-row">
                <span className="usage-row-name">
                  <span className="usage-swatch" style={{ background: slot ? `var(--series-${slot})` : "var(--border)" }} />
                  {KIND_LABELS[kind.kind]}
                  <span className="muted small"> {whole.format(kind.calls)}회</span>
                </span>
                <strong className="usage-num">{kind.kind === "narration" ? "무료" : formatUsd(kind.usd)}</strong>
                <span className="usage-row-detail small muted">
                  {units ??
                    `입력 ${tokens(kind.inputTokens)} · 출력 ${tokens(kind.outputTokens)} 토큰${kind.webSearches ? ` · 웹 검색 ${kind.webSearches}회` : ""}${kind.untracked ? ` · ${kind.untracked}회는 토큰 기록 전*` : ""}`}
                </span>
                <span className="usage-meter" aria-hidden>
                  <span
                    style={{
                      width: `${pct(kind.usd, report.kinds[0].usd || 1)}%`,
                      background: slot ? `var(--series-${slot})` : "var(--border)",
                    }}
                  />
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="empty muted">기록이 없습니다.</p>
      )}

      <h2>채널별</h2>
      {report.channels.length ? (
        <ul className="usage-rows">
          {report.channels.map((channel) => (
            <li key={channel.channel ?? "none"} className="usage-row">
              <span className="usage-row-name">
                {channel.channel ? <Link href={`/channels/${channel.channel}`}>{channel.label}</Link> : channel.label}
                <span className="muted small"> {whole.format(channel.calls)}회</span>
              </span>
              <strong className="usage-num">{formatUsd(channel.usd)}</strong>
              <span className="usage-meter" aria-hidden>
                <span style={{ width: `${pct(channel.usd, maxChannel || 1)}%`, background: "var(--accent-strong)" }} />
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="empty muted">기록이 없습니다.</p>
      )}

      {claudeModels.length ? (
        <>
          <h2>Claude 모델별 토큰</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>모델</th>
                  <th className="usage-td-num">호출</th>
                  <th className="usage-td-num">입력</th>
                  <th className="usage-td-num">출력</th>
                  <th className="usage-td-num">비용</th>
                </tr>
              </thead>
              <tbody>
                {claudeModels.map((model) => (
                  <tr key={model.model}>
                    <td>
                      <code>{model.model}</code>
                    </td>
                    <td className="usage-td-num">{whole.format(model.calls)}</td>
                    <td className="usage-td-num">{tokens(model.inputTokens)}</td>
                    <td className="usage-td-num">{tokens(model.outputTokens)}</td>
                    <td className="usage-td-num">{formatUsd(model.usd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}

      {report.videoEpisodes.length ? (
        <>
          <h2>AI 영상 생성비 상위 5편</h2>
          <p className="muted small">선택 기간에 생성한 장면 영상만 집계합니다. 다시 만든 영상은 포함하고 삭제한 쇼츠는 제외합니다.</p>
          <ol className="usage-rows usage-top">
            {report.videoEpisodes.map((episode) => (
              <li key={episode.id} className="usage-row">
                <span className="usage-row-name">
                  <Link href={`/episodes/${episode.id}`}>#{episode.id} {episode.topic}</Link>
                  <span className="muted small"> {episode.label} · {episode.calls}회 · {episode.seconds}초</span>
                </span>
                <strong className="usage-num">{formatUsd(episode.usd)}</strong>
              </li>
            ))}
          </ol>
        </>
      ) : null}

      {report.episodes.length ? (
        <>
          <h2>비용이 많이 든 쇼츠</h2>
          <ol className="usage-rows usage-top">
            {report.episodes.map((episode) => (
              <li key={episode.id} className="usage-row">
                <span className="usage-row-name">
                  <Link href={`/episodes/${episode.id}`}>
                    #{episode.id} {episode.topic}
                  </Link>
                  <span className="muted small"> {episode.label}</span>
                </span>
                <strong className="usage-num">{formatUsd(episode.usd)}</strong>
              </li>
            ))}
          </ol>
        </>
      ) : null}

      <h2>계산 방식</h2>
      <ul className="small muted usage-notes">
        <li>비용은 호출마다 공개 단가로 계산한 예상치입니다(Claude 토큰 단가, Gemini 영상 초당·이미지 장당).</li>
        {report.anthropicBilled !== null ? (
          <li>
            같은 기간 Anthropic 실제 청구는 <strong>{formatUsd(report.anthropicBilled)}</strong>입니다(UTC 날짜 기준, 매일 갱신).
            {report.anthropicBilled > totals.claudeUsd
              ? " 위 Claude 계산값과의 차이는 주로 PR 코드 리뷰·자동 수정(@claude)처럼 파이프라인 밖에서 쓴 몫입니다."
              : ""}{" "}
            <Link href="/settings#costs">자세히</Link>
          </li>
        ) : null}
        <li>Gemini 실제 청구는 Google AI Studio 사용량 화면에서 볼 수 있습니다.</li>
        <li>내레이션(Google Chirp 3 HD)은 월 무료 한도 안에서만 만들어 비용이 들지 않습니다.</li>
        {untracked ? <li>* 이 화면을 만들기 전 기록은 비용만 남아 있어 토큰이 0 으로 보입니다(대본은 토큰까지 있음).</li> : null}
      </ul>
    </>
  );
}
