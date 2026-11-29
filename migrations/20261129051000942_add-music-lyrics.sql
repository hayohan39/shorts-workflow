-- 하박 가사: 붙여 넣은 가사와, 자동 맞추기(align 단계, GitHub Actions)·직접 조정으로 정한 줄별 시각.
--   lyrics      : 붙여 넣은 가사 원문(Suno 의 [Chorus] 같은 표시 포함). 바꾸면 lyric_lines 를 비운다(앱).
--   lyric_lines : [{ text, start, end, auto }] 곡 처음 기준 초. 음원을 바꾸면 비운다(앱).
alter table music_tracks
  add column lyrics text not null default '' check (length(lyrics) <= 5000),
  add column lyric_lines jsonb check (lyric_lines is null or jsonb_typeof(lyric_lines) = 'array');

-- 가사 맞추기 단계(align). 음악형 대기(queued) 중에 돌고 상태는 바꾸지 않는다.
alter table episodes drop constraint episodes_step_check;
alter table episodes
  add constraint episodes_step_check check (step in ('script', 'voice', 'render', 'compose', 'upload', 'reschedule', 'align'));
