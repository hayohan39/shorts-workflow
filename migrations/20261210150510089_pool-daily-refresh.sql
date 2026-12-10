-- (A) "매일 자동 수집"을 편집형 채널 소재 풀 매일 채우기로 바꾼다(무료 소스만, Claude 없음).
--     예전 태그 기반 수집은 쓰지 않았다(태그 0개, 자동 수집 0회) → 태그 표와 연결 열을 지운다.
--     settings.clips_daily 는 그대로 "매일 풀 채우기" 켜기·끄기로 쓴다. 무료라 켜 둔다.
alter table clip_collections drop column tag_id;
drop table clip_tags;
update settings set clips_daily = true, updated_at = now();

-- (B) 스토리 추천 때 Claude 에게 보여 준 횟수. 덜 보여 준 소재·검색어부터 골고루 보여 준다.
alter table clip_candidates add column pool_shown_count integer not null default 0;
