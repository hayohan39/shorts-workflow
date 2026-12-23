-- 편집형 장면 하나의 소재 바꾸기: 그 장면에서 새로 찾은(고른) 소재의 수집. null 이면 지금까지처럼 쇼츠 전체의 소재 찾기.
alter table clip_collections add column scene_no integer check (scene_no >= 1);
create index clip_collections_scene_idx on clip_collections (episode_id, scene_no, id desc) where scene_no is not null;

-- iNaturalist 사진 가운데 주소에 확장자가 없는 것("…/square.")은 큰 원본 대신 75px 썸네일 주소가 저장됐다(2026-12-23 #33 네 번째 장면).
-- 원본 주소로 고친다. 이미 받아 둔 작은 파일은 그대로이므로 그 장면은 화면에서 소재를 바꿔야 한다.
update clip_candidates
   set download_url = regexp_replace(download_url, '/square\.$', '/original.'),
       preview_url = regexp_replace(preview_url, '/square\.$', '/medium.'),
       thumbnail_url = regexp_replace(thumbnail_url, '/square\.$', '/small.')
 where source = 'inaturalist' and download_url ~ '/square\.$';
