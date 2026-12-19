import { MAX_TARGET_SECONDS } from "@/pipeline/script/schema";
import { LIMITS, type UploadText } from "@/pipeline/youtube/metadata";

// 최종 검수의 "올리기 전 확인" 목록. 업로드에 쓰는 값(buildUploadText)과 합성 결과를 보고 자동으로 정한다(DB 를 모르는 순수 규칙).
//   ok: 문제 없음 · warn: 올리기 전에 보는 게 좋음 · info: 알림(선택 항목 등)

export interface ReviewCheck {
  state: "ok" | "warn" | "info";
  label: string;
  detail: string;
}

const bytes = (text: string) => new TextEncoder().encode(text).length;
const number = (n: number) => n.toLocaleString("ko-KR");

export function reviewChecks(input: {
  /** 완성 영상 길이(초) */
  seconds: number;
  /** 길이 한도(초). 생성형·편집형은 50초, 하박은 음원 전체(3분까지). */
  maxSeconds?: number;
  text: UploadText;
  /** 장면에 쓴 무료 클립 수 */
  clips: number;
  /** CC BY-SA(동일조건) 클립이 있는가 */
  shareAlike: boolean;
  pinnedComment: string;
}): ReviewCheck[] {
  const { text, maxSeconds = MAX_TARGET_SECONDS } = input;
  const limit = maxSeconds % 60 === 0 ? `${maxSeconds / 60}분` : `${maxSeconds}초`;
  const descriptionBytes = bytes(text.description);
  const hashtags = (text.description.match(/#[^\s#]+/g) ?? []).length;
  // finishUploadText 는 다음 글자(최대 4바이트)가 안 들어갈 때 "…"를 붙여 자르므로, 잘렸으면 한도 4바이트 안쪽이다.
  const truncated = text.description.endsWith("…") && descriptionBytes > LIMITS.descriptionBytes - 4;
  const checks: ReviewCheck[] = [
    input.seconds > 0 && input.seconds <= maxSeconds + 0.5
      ? { state: "ok", label: "길이", detail: `${input.seconds.toFixed(1)}초 · ${limit} 이하` }
      : { state: "warn", label: "길이", detail: `${input.seconds.toFixed(1)}초 · ${limit}을 넘습니다. 길이를 줄이세요` },
    { state: "ok", label: "소리·자막", detail: "음량을 -14 LUFS 로 맞추고 자막을 넣어 합성했습니다" },
    {
      state: "ok",
      label: "제목",
      detail: `${[...text.title].length}/${LIMITS.title}자`,
    },
    truncated
      ? { state: "warn", label: "설명", detail: `${number(LIMITS.descriptionBytes)}바이트를 넘어 끝이 잘립니다. 설명을 줄이세요` }
      : {
          state: "ok",
          label: "설명·태그",
          detail: `설명 ${number(descriptionBytes)}/${number(LIMITS.descriptionBytes)}바이트 · 해시태그 ${hashtags}개 · 태그 ${text.tags.length}개`,
        },
    {
      state: "info",
      label: "AI 생성 표시",
      detail: text.synthetic ? '"변경되거나 합성된 콘텐츠"로 올립니다' : "표시하지 않고 올립니다",
    },
  ];
  if (input.clips > 0) {
    checks.push(
      input.shareAlike
        ? { state: "warn", label: "출처", detail: "CC BY-SA(동일조건) 클립이 있습니다. 원치 않으면 장면을 바꾸세요" }
        : { state: "ok", label: "출처", detail: `무료 클립 ${input.clips}개의 출처를 설명 끝에 넣었습니다` },
    );
  }
  checks.push(
    input.pinnedComment
      ? { state: "ok", label: "고정 댓글", detail: "초안이 있습니다. 올린 뒤 직접 달고 고정하세요" }
      : { state: "info", label: "고정 댓글", detail: "선택 · 비어 있습니다" },
  );
  return checks;
}
