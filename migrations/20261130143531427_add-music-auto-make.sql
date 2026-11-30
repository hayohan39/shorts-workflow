-- 하박 "자동 만들기": 켜져 있으면 가사 맞추기가 끝난 같은 실행에서 가사 확정 → 이미지 → 합성까지 이어서 한다.
-- 이어 가기를 시작할 때 끈다(한 번만). 그냥 "자동 맞추기" 로 저장하면 끈다.
alter table music_tracks add column auto_make boolean not null default false;
