-- 채널마다 영상 길이 범위(채널 설정에서 고른다): 최소·적정·최대(초, 5초 단위, 20~55).
--   적정: 길이 "자동"일 때 대본이 맞추는 길이(앞뒤 5초 안팎). 최소·최대: 고를 수 있는 길이와 자동 길이의 범위.
-- 기본값은 지금까지와 같은 20·30·50초다.
alter table channels
  add column length_min integer not null default 20,
  add column length_target integer not null default 30,
  add column length_max integer not null default 50,
  add constraint channels_length_range_check check (
    length_min between 20 and 55 and length_target between 20 and 55 and length_max between 20 and 55
    and length_min % 5 = 0 and length_target % 5 = 0 and length_max % 5 = 0
    and length_min <= length_target and length_target <= length_max
  );
