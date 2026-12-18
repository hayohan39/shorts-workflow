import { scriptCost, type Script } from "@/pipeline/scripts";
import { formatUsd } from "@/pipeline/script/pricing";
import { countChars, narrationRangeLabel, RULES, type EvidenceLevel, type LengthRules } from "@/pipeline/script/schema";
import { ScriptActions, ScriptEditForm } from "./script-forms";

const EVIDENCE_LABELS: Record<EvidenceLevel, string> = {
  strong: "근거 있음",
  limited: "근거 제한적",
  none: "근거 없음",
};

const FIELD_LABELS: Record<string, string> = {
  narration: "내레이션",
  title: "제목",
  description: "설명란",
  tags: "해시태그",
  research: "근거",
  scenes: "장면",
};

function fieldLabel(field: string): string {
  const scene = /^scenes\.(\d+)$/.exec(field);
  return scene ? `${scene[1]}번 장면` : (FIELD_LABELS[field] ?? field);
}

/**
 * 작업실의 대본 묶음: 머리(버전·글자 수·비용), 확인할 것, 장면 목록(children), 근거·유튜브 정보(접힘), 검토 버튼, footer.
 * reviewing 이면 승인·반려·직접 수정 버튼을 보여 준다.
 */
export function ScriptReview({
  script,
  rules,
  reviewing,
  footer,
  children,
}: {
  script: Script;
  rules: LengthRules;
  reviewing: boolean;
  /** 카드 맨 아래에 붙일 것(대본 다시 고치기·참고 사례로 저장). */
  footer?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const cost = script.source === "generated" ? scriptCost(script) : null;
  const length = countChars(script.narration);
  const lengthOk = length >= rules.narrationMin && length <= rules.narrationMax;
  const titleLength = [...script.title].length;

  return (
    <section id="script" className="ws-card">
      <div className="ws-card-head">
        <div>
          <h2>대본 · 장면</h2>
          <p className="ws-hint">
            v{script.version}
            {script.source === "edited" ? " 직접 수정" : ""} ·{" "}
            <span className={lengthOk ? undefined : "warn"}>
              내레이션 {length}자({narrationRangeLabel(rules)})
            </span>
            {cost !== null ? ` · 약 ${formatUsd(cost)}` : ""}
          </p>
        </div>
      </div>

      {script.warnings.length ? (
        <div className="callout warn-box">
          <strong>확인할 것 {script.warnings.length}건</strong>
          <ul className="small">
            {script.warnings.map((problem, i) => (
              <li key={i}>
                {fieldLabel(problem.field)}: {problem.message}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {children}

      <details className="ws-fold">
        <summary>근거 {script.research.length}개</summary>
        <ul className="research">
          {script.research.map((item, i) => (
            <li key={i}>
              <span className={`evidence evidence-${item.evidence}`}>{EVIDENCE_LABELS[item.evidence]}</span> {item.claim}
              {item.sources.length ? (
                <ul className="small">
                  {item.sources.map((source) => (
                    <li key={source.url}>
                      <a href={source.url} target="_blank" rel="noreferrer">
                        {source.title || source.url}
                      </a>
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
      </details>

      <details className="ws-fold">
        <summary>
          유튜브 제목·설명 <span className="muted small">{script.title}</span>
        </summary>
        <p>
          <strong>{script.title}</strong>{" "}
          <span className={titleLength > RULES.titleMax ? "warn small" : "muted small"}>({titleLength}자)</span>
        </p>
        <p className="small">{script.tags.join(" ")}</p>
        <p className="small prewrap">{script.description}</p>
        <p className="small muted">
          AI 합성 콘텐츠 표시: {script.needsAiDisclosure ? "켬 (실사풍 인물 장면 있음)" : "끔"}
          {script.model ? ` · ${script.model}` : ""}
          {script.usage ? ` · 웹 검색 ${script.usage.webSearches ?? 0}회` : ""}
        </p>
      </details>
      {script.reviewerNote ? <p className="small">검토 메모: {script.reviewerNote}</p> : null}

      {reviewing ? (
        <div className="ws-actions">
          <ScriptActions episodeId={script.episodeId} />
          <ScriptEditForm script={script} />
        </div>
      ) : null}
      {footer}
    </section>
  );
}
