import { formatDateTime } from "@/lib/format";
import { STAGE_LABELS, type AiReview } from "@/pipeline/autopilot/store";

/** 자동 운전이 사람 대신 한 검토 기록. 검토한 적이 없으면 아무것도 보이지 않는다. */
export function AiReviews({ reviews }: { reviews: AiReview[] }) {
  if (!reviews.length) return null;
  const latest = reviews[0];
  return (
    <details className="ws-fold">
      <summary>
        AI 리뷰 {reviews.length}번 · 마지막: {STAGE_LABELS[latest.stage]} {latest.passed ? "✅ 통과" : "✋ 고칠 것 있음"}
      </summary>
      <ul className="stack">
        {reviews.map((review) => (
          <li key={review.id}>
            <strong className="small">
              {review.passed ? "✅" : "✋"} {STAGE_LABELS[review.stage]} v{review.scriptVersion}
            </strong>
            <span className="muted small"> · {formatDateTime(review.createdAt)}</span>
            {review.issues.length ? (
              <ul className="small">
                {review.issues.map((issue, index) => (
                  <li key={index} className={issue.severity === "blocker" ? "error" : "muted"}>
                    {issue.scene ? `장면 ${issue.scene}: ` : ""}
                    {issue.problem}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted small">지적할 것이 없었습니다.</p>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}
