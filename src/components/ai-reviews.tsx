import { formatDateTime } from "@/lib/format";
import { REVIEW_STAGES, STAGE_CHECKS, STAGE_LABELS, type AiReview, type ReviewStage } from "@/pipeline/autopilot/store";

type State = { mark: string; text: string; tone: "ok" | "bad" | "none" };

/** 단계 하나의 결과. rounds 는 오래된 것부터, later 는 뒤 단계 기록이 있는가. */
function stateOf(rounds: AiReview[], later: boolean): State {
  const last = rounds.at(-1);
  if (!last) return { mark: "–", text: later ? "기록 없음" : "아직", tone: "none" };
  if (!last.passed) return { mark: "✋", text: "막힘", tone: "bad" };
  return { mark: "✅", text: rounds.length > 1 ? `고쳐서 ${rounds.length}번째에 통과` : "통과", tone: "ok" };
}

function Round({ review, label }: { review: AiReview; label: string | null }) {
  return (
    <li>
      <span className="small muted">
        {label ? `${label} · ` : ""}
        {review.passed ? "통과" : "막힘"} · {formatDateTime(review.createdAt)}
      </span>
      {review.issues.length ? (
        <ul className="small">
          {review.issues.map((issue, index) => (
            <li key={index}>
              {review.stage === "topic" ? null : <strong className={issue.severity === "blocker" ? "error" : "muted"}>{issue.severity === "blocker" ? "고쳐야 함" : "참고"} </strong>}
              {issue.scene ? `장면 ${issue.scene}: ` : ""}
              {issue.problem}
            </li>
          ))}
        </ul>
      ) : (
        <p className="small">지적할 것이 없었습니다.</p>
      )}
    </li>
  );
}

/** 자동 운전이 사람 대신 한 검토를 단계별로: 주제 → 대본 → 목소리 → 완성 영상. 검토한 적이 없으면 아무것도 보이지 않는다. */
export function AiReviews({ reviews }: { reviews: AiReview[] }) {
  if (!reviews.length) return null;
  const roundsOf = (stage: ReviewStage) => reviews.filter((review) => review.stage === stage).reverse();
  const steps = REVIEW_STAGES.map((stage, index) => {
    const rounds = roundsOf(stage);
    return { stage, rounds, state: stateOf(rounds, REVIEW_STAGES.slice(index + 1).some((next) => roundsOf(next).length)) };
  });
  return (
    <details className="review-steps">
      <summary>
        <span className="review-steps-title">AI 리뷰</span>
        <span className="review-chips">
          {steps.map(({ stage, state }) => (
            <span key={stage} className={`review-chip review-chip-${state.tone}`}>
              {state.mark} {STAGE_LABELS[stage]}
            </span>
          ))}
        </span>
      </summary>
      <ol className="review-stages">
        {steps.map(({ stage, rounds, state }) => (
          <li key={stage}>
            <strong>
              {STAGE_LABELS[stage]} <span className={state.tone === "bad" ? "error small" : "muted small"}>{state.text}</span>
            </strong>
            <p className="muted small">보는 것: {STAGE_CHECKS[stage]}</p>
            {rounds.length ? (
              <ul className="review-rounds">
                {rounds.map((review, index) => (
                  <Round key={review.id} review={review} label={rounds.length > 1 ? `${index + 1}번째` : null} />
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ol>
    </details>
  );
}
