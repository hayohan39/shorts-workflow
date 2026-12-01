-- 채널 대표 캐릭터 참고 이미지를 여러 장(최대 4장, 첫 장이 대표)으로. 기존 한 장은 첫 장으로 옮긴다.
-- character_image_url 은 더 쓰지 않는다(배포 순서상 마이그레이션이 먼저 돌아 지금 도는 앱이 읽을 수 있어 이번에는 지우지 않는다).
alter table channels
  add column character_image_urls text[] not null default '{}'
    check (coalesce(array_length(character_image_urls, 1), 0) <= 4);
update channels set character_image_urls = array[character_image_url] where character_image_url is not null;
