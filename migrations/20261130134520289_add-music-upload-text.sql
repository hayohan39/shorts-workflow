-- 하박 유튜브 업로드 문구(제목·설명·태그·합성 콘텐츠 표시). 화면에서 고친 값만 저장하고, 없으면(null)
-- Claude 가 지은 곡 제목·컨셉 + 채널 설명 끝문구로 채운 기본값을 쓴다(src/pipeline/music/upload.ts).
alter table music_tracks
  add column upload_text jsonb check (upload_text is null or jsonb_typeof(upload_text) = 'object');
