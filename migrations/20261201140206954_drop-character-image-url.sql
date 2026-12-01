-- 채널 대표 캐릭터 참고 이미지를 여러 장(character_image_urls)으로 옮긴 뒤(#69) 더 쓰지 않는 한 장짜리 열을 지운다.
-- 값은 #69 마이그레이션에서 character_image_urls 첫 장으로 옮겨 두었다.
alter table channels drop column character_image_url;
