-- 채택한 원본의 자동 추적 정보. 사용자가 바꾼 구도는 해당 쇼츠의 assets.meta에만 저장한다.
alter table clip_candidates add column bird_focus jsonb;
