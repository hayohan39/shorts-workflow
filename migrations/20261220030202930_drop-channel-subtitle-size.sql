-- 3단계 자막 크기(subtitle_size)는 2026-12-19 subtitle_font 로 바꾼 뒤 읽는 코드가 없다(배포 중 예전 코드를 위해 남겨 둔 것).
alter table channels drop column subtitle_size;
