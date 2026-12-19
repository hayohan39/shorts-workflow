-- 업로드 뒤 직접 달아 고정할 댓글 초안(최종 검수 화면에서 쇼츠 댓글 모양으로 미리 본다).
-- 유튜브 API 는 댓글 고정을 지원하지 않고, 댓글 달기에는 지금보다 넓은 권한이 필요해 자동으로 달지 않는다.
alter table episodes
  add column pinned_comment text not null default '' check (length(pinned_comment) <= 1000);
