# 남은 할 일

[구현 현황과 병합 이력](status.md) · [미결 결정](decisions.md#미결) · [유튜브 연결 방법](youtube-setup.md)

## 개발 확인

- [ ] 새새 열매 실제 수집에서 Archive 페이지 이동과 짧은 영상 비율, GBIF·Europeana의 MP4 호스트와 길이 확인 성공률, NPS의 퍼블릭 도메인 표기 여부를 점검한다. 소스별 첫 20건을 [같은 기준](clips-sources-research.md#도입-판단-방법)으로 비교한다. 긴 Archive 영상의 시작점 수동 선택은 아직 지원하지 않는다.
- [ ] Visual WetlandBirds의 Zenodo 원본 이용 조건을 대조한다. README와 LICENSE가 서로 다르므로 확인 전에는 게시용으로 수집하지 않는다.

- [ ] 하박 ‘자동 만들기’의 키 전달을 별도 수정한다. [연속 실행](../src/pipeline/chain.ts)은 `align`에서 같은 프로세스의 `render`로 넘어가지만
  [Actions](../.github/workflows/pipeline.yml)는 최초 입력이 `render`일 때만 Gemini 키를 전달한다.
  새 이미지가 필요하면 키가 누락된다. 일반 가사 정렬과 Python 하위 프로세스에는 키를 주지 않고 자동 생성에만 전달되는지 모의 실행으로 확인한다.
- [ ] 쇼츠별 재생성 비용을 분리하려면 [사용량 기록](../src/pipeline/usage.ts)에 재생성 여부를 추가한다. 이전 기록은 구분 불가로 표시한다.
- [ ] 다음 실제 제작 때 Nano Banana 3의 캐릭터 일관성과 2K 세로 출력을 확인하고 사용량 탭의 예상 비용을 Google 청구 내역과 비교한다.
- [ ] 비동기 Batch를 검토한다. 요청 ID 저장, 중복 요청 방지, 결과 회수, 부분 실패·취소 처리와 별도 단가 집계가 필요하다.

## 보안 운영 확인

- [ ] Google Cloud에서 Gemini 키의 API 제한과 비정상 사용 기록을 확인한다. 노출 징후가 있으면 키를 교체하고 이전 키를 폐기한다.
- [ ] 기존 영상 다운로드가 다른 호스트나 리디렉션을 요구하면 키를 전달하기 전에 공식 다운로드 사양을 확인한다.

## 사용자와 확인할 운영 항목

기존 체크리스트에서 확인 결과가 남지 않은 항목이다. 실제 설정을 확인한 뒤 완료 처리한다.

- [ ] 라쿤씨 토큰 Secret 이름 바꾸기: 같은 토큰을 `YOUTUBE_REFRESH_TOKEN_RACCOON` 으로 새로 넣고, 첫 업로드 확인 뒤 옛 `YOUTUBE_REFRESH_TOKEN` 삭제
- [ ] 새새 열매 유튜브 연결: `node scripts/youtube-auth.mjs` → Secret `YOUTUBE_REFRESH_TOKEN_SAESAE` + 채널 설정에 채널 ID
- [ ] 하박(음악 채널): 유튜브 채널 만들기 → Secret `YOUTUBE_REFRESH_TOKEN_MUSIC` + 채널 설정에 채널 ID
- [ ] 산모건강 뚱이씨 유튜브 연결: `node scripts/youtube-auth.mjs` → Secret `YOUTUBE_REFRESH_TOKEN_TTUNGI` + 채널 설정에 채널 ID
- [ ] 산모건강 뚱이씨: 캐릭터 이미지 올리기, 자동 추천 켜기(채널 설정)
- [ ] Suno 유료 플랜 확인(상업적 이용), 실존 가수 목소리·상표 흉내 피하기
- [ ] 라쿤씨 첫 예약 업로드 → Studio 에서 예약 시각·시각 변경이 보이는지
- [ ] 새새 열매 수동 추천 후 행동 검색어·출처·기획 구성이 달라지는지 확인한다. Openverse 익명 한도와 원본 라이선스를 확인한다. Pexels는 신규 키 발급이 중단돼 보류한다(2026-12-17, 키가 없으면 검색에서 자동으로 빠진다).
- [ ] 새새 열매에서 가장자리의 새와 빠르게 움직이는 새가 나온 실제 클립을 채택한다. 영상 탭에서 자동 추적과 수동 보정 결과를 합성본과 비교하고 추적 누락 빈도 및 Actions 시간을 확인한다.
- [ ] 나이아신아미드 쇼츠 수정본을 합성해 원본과 5~10초 구간을 비교하고 재업로드 여부를 결정한다.
- [ ] 합성 영상을 휴대폰으로 확인(자막 크기·위치, 고지, 음량)
- [ ] GitHub Actions 결제·지출 한도 확인
- [ ] 영상이 더 쌓이면 말 속도(초당 4.4자) 다시 재기

## 나중에

자동 재시도 · 완료·실패 알림 · YouTube Analytics 반영
