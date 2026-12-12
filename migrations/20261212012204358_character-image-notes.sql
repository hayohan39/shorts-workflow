-- 채널 대표 캐릭터를 그릴 때 지킬 표현 지침(예: 발톱·미세한 털 결은 그리지 않기). 캐릭터 장면 이미지 프롬프트 끝에 붙는다.
alter table channels
  add column character_image_notes text not null default '' check (char_length(character_image_notes) <= 300);
