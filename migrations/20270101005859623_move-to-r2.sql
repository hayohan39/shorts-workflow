-- 파일 저장소를 Vercel Blob 에서 Cloudflare R2 로 옮긴다. 옛 저장소는 무료 한도를 넘어 막혀 있어 파일을 옮겨 올 수 없다.
-- 다시 만들 수 있는 것만 비운다. 이미 유튜브에 올린 쇼츠의 파일 주소(assets)와 캐릭터 이미지는 그대로 둔다.

-- 저장해 둔 무료 소재: 원본 주소가 남아 있어 다시 저장할 수 있게 한다. 이미 쓴 것은 추천에 다시 나오지 않게 표시를 남긴다.
update clip_candidates
   set pool_used_at = coalesce(pool_used_at, adopted_at, now()), blob_url = null, adopted_at = null, bird_focus = null
 where blob_url like 'https://%.public.blob.vercel-storage.com/%';

-- 목소리 샘플: 설정 화면 버튼으로 다시 만든다(무료).
delete from voice_samples where url like 'https://%.public.blob.vercel-storage.com/%';

-- 자동 운전이 만들다 멈춘 주제: 대본은 두고 파일만 비워 큐로 되돌린다. 지금 만드는 중인 것은 건드리지 않는다.
delete from assets a using autopilot_topics t, episodes e
 where a.episode_id = t.episode_id and e.id = t.episode_id and e.youtube_video_id is null
   and t.status in ('queued', 'used') and coalesce(e.step_state, '') not in ('pending', 'running')
   and a.url like 'https://%.public.blob.vercel-storage.com/%';
update episodes e set status = 'approved', step = null, step_state = null, error = null, updated_at = now()
  from autopilot_topics t
 where t.episode_id = e.id and t.status = 'used' and e.youtube_video_id is null and coalesce(e.step_state, '') not in ('pending', 'running');
update autopilot_topics t set status = 'queued', decided_at = now()
  from episodes e
 where t.episode_id = e.id and t.status = 'used' and e.youtube_video_id is null and e.status = 'approved';
