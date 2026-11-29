-- 하박 이미지: 영상 구간을 가사 줄 경계로 2~3 장면으로 나누고, 장면마다 이미지 하나(ManyMotions 생성 또는 직접 올리기).
--   image_plan : { version, style, scenes: [{ no, start, end, prompt }] } 곡 처음 기준 초.
--                음원·구간·가사가 바뀌면 비운다(앱). 이미지는 assets(kind=image, scene_no, meta.planVersion)에 남는다.
alter table music_tracks
  add column image_plan jsonb check (image_plan is null or jsonb_typeof(image_plan) = 'object');
