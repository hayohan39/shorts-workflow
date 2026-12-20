-- 쇼츠마다 고르는 합성 설정(작업실의 "편집"에서 미리보기를 보며 고른다). null 이면 채널 기본값을 쓴다.
--   narration_speed: 내레이션 배속 1.0~1.5(0.1 단위). 합성 때 음 높이를 유지한 채 빠르게 한다.
--   subtitle_font: 자막 글씨 크기(px, 1080px 폭 기준) 44~88, 2px 단위.
alter table episodes
  add column narration_speed numeric(2, 1) check (narration_speed between 1.0 and 1.5),
  add column subtitle_font integer check (subtitle_font between 44 and 88 and subtitle_font % 2 = 0);
