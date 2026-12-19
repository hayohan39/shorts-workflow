-- 채널 합성 설정 두 가지(채널 설정에서 고른다).
--   narration_speed: 내레이션 배속 1.0~1.5(0.1 단위). 합성 때 음 높이를 유지한 채 빠르게 한다(내레이션은 다시 만들지 않는다).
--   subtitle_font: 자막 글씨 크기(px, 1080px 폭 기준) 44~88, 2px 단위. 지금까지의 3단계(subtitle_size)를 대신한다.
alter table channels
  add column narration_speed numeric(2, 1) not null default 1.0 check (narration_speed between 1.0 and 1.5),
  add column subtitle_font integer not null default 72 check (subtitle_font between 44 and 88 and subtitle_font % 2 = 0);

-- 3단계로 고른 값은 같은 크기로 옮긴다(작게 56 · 보통 64 · 크게 72).
update channels set subtitle_font = case subtitle_size when 'small' then 56 when 'medium' then 64 else 72 end;

-- subtitle_size 는 이제 쓰지 않는다. 배포 중(마이그레이션 → 새 코드 사이) 예전 코드가 읽을 수 있어 지우지 않고 남긴다
-- (다음 마이그레이션에서 지운다, docs/todo.md).
comment on column channels.subtitle_size is '사용 안 함(subtitle_font 로 대체). 다음 마이그레이션에서 지운다.';
