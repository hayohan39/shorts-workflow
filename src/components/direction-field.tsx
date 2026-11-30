import { DIRECTION_MAX } from "@/pipeline/script/schema";

/** 대본 방향(선택): 대본 생성 때 Claude 에게 같이 보내는 이 편의 톤·느낌·구성. */
export function DirectionField({ defaultValue = "", music = false }: { defaultValue?: string; music?: boolean }) {
  return (
    <label className="field">
      <span>{music ? "제작 방향 (선택)" : "대본 방향 (선택)"}</span>
      <textarea
        name="direction"
        rows={3}
        maxLength={DIRECTION_MAX}
        defaultValue={defaultValue}
        placeholder={
          music
            ? "예: 제목은 아재개그 말장난으로. 이미지는 겨울밤 포장마차, 따뜻한 수채화 느낌."
            : "예: 친구한테 말하듯 가볍고 빠르게. 첫 문장은 반전으로, 마지막은 질문으로 끝내기."
        }
      />
      <small className="muted">
        {music
          ? "이 곡에만 쓰는 제목·컨셉·이미지 요청입니다. Claude 가 제목을 짓고 이미지 프롬프트를 쓸 때 같이 받습니다. 모든 하박 곡에 공통인 지시는 채널 설정의 \u201c채널 지침\u201d에 적으세요."
          : "이 편에만 쓰는 말투·느낌·구성 요청입니다. 채널 공통 지침은 채널 설정의 \u201c대본 지침\u201d에 적으세요."}
      </small>
    </label>
  );
}
