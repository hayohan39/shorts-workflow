-- 채널 대표 캐릭터: 참고 이미지(공개 Blob 주소)·이름·설명과 장면 생성에 쓸지. 이미지가 없거나 꺼져 있으면 지금처럼 만든다.
alter table channels
  add column character_image_url text,
  add column character_name text not null default '' check (char_length(character_name) <= 40),
  add column character_description text not null default '' check (char_length(character_description) <= 300),
  add column character_enabled boolean not null default false;
