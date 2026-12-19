-- 채널별 영상 자막 글씨 크기(채널 설정에서 고른다). 기본값은 지금까지 쓰던 크기(크게)다.
-- small 56px · medium 64px · large 72px(1080px 폭 기준). 하박 가사 자막은 같은 단계에서 4px 크게 쓴다.
alter table channels
  add column subtitle_size text not null default 'large' check (subtitle_size in ('small', 'medium', 'large'));
