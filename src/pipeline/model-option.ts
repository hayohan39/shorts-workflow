/** 설정 화면 드롭다운의 모델 선택지. */
export interface ModelOption {
  /** 저장·생성 요청에 그대로 쓰는 ID. */
  id: string;
  label: string;
  /** 짧은 부가 정보(길이·참고 이미지 수 등). 없으면 빈 문자열. */
  detail: string;
}
