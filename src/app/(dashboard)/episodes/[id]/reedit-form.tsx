"use client";

import { useActionState, useState } from "react";
import { reeditEpisodeAction } from "../../actions";

export function ReeditForm({ id, videos, price }: {
  id: number;
  videos: { no: number; time: string; narration: string }[];
  price: number;
}) {
  const [state, action, pending] = useActionState(reeditEpisodeAction, {});
  const [selected, setSelected] = useState<number[]>([]);
  return (
    <details className="manual">
      <summary>수정본 만들기</summary>
      <form className="stack" action={action}>
        <input type="hidden" name="id" value={id} />
        <p>대본과 내레이션, 장면을 새 쇼츠에 복사합니다. 원본과 유튜브 공개 상태는 그대로 유지됩니다.</p>
        {videos.length > 0 && (
          <fieldset className="choices" disabled={pending}>
            <legend>이미지로 교체할 영상 장면 (선택)</legend>
            <p className="small muted">예상 구간입니다. 반복만 없애려면 선택 없이 먼저 다시 합성해 보세요.</p>
            {videos.map(({ no, time, narration }) => (
              <label key={no} className={selected.includes(no) ? "choice choice-active" : "choice"}>
                <input type="checkbox" name="replace" value={no} checked={selected.includes(no)}
                  onChange={(e) => setSelected(e.target.checked ? [...selected, no] : selected.filter((n) => n !== no))} />
                <span><strong>{no}번 {time}</strong><br />{narration}</span>
              </label>
            ))}
          </fieldset>
        )}
        <p className="small muted">{selected.length
          ? `복사 후 장면 탭에서 이미지 ${selected.length}장 생성을 시작하세요. 예상 출력 비용 $${(selected.length * price).toFixed(4)}`
          : "복사 후 영상 탭에서 AI 생성 비용 없이 다시 합성할 수 있습니다."}</p>
        {state.error && <p role="alert" className="warn">{state.error}</p>}
        <button type="submit" disabled={pending}>{pending ? "복사 중…" : "수정본 만들고 열기"}</button>
      </form>
    </details>
  );
}
