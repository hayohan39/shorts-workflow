-- 영상 길이 "자동": null 이면 주제·컨셉에 맞게 Claude 가 길이·장면 수(4~7)를 정한다(지킬 것은 1분 미만).
-- 대본 쇼츠 채널(생성형·편집형)의 새 쇼츠 기본 길이를 자동으로 바꾼다. 하박(음악형)은 음원 길이를 쓰므로 그대로 둔다.
-- 기존 쇼츠의 길이는 바꾸지 않는다. 범위 검사(20~55초, 5초 단위)는 그대로이고 null 은 통과한다.
alter table episodes alter column target_seconds drop not null;
alter table episodes alter column target_seconds drop default;
alter table channels alter column default_seconds drop not null;
update channels set default_seconds = null where route in ('ai', 'clips');
