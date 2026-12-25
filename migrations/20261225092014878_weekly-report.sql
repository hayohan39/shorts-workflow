-- 유튜브 성과 수집(매일)과 주간 보고서(src/pipeline/stats).
-- 하루 한 줄씩 그때까지의 누적값을 남긴다. 주간 증가분은 두 날의 차이로 구한다. day 는 한국 날짜.
create table video_stats (
  episode_id integer not null references episodes (id) on delete cascade,
  day date not null,
  views bigint not null,
  likes bigint not null,
  comments bigint not null,
  -- YouTube Analytics 값. 권한이 없거나 아직 집계 전이면 null
  engaged_views bigint,
  avg_view_seconds numeric(7, 1),
  avg_view_pct numeric(6, 1),
  subscribers_gained integer,
  primary key (episode_id, day)
);

create table channel_stats (
  channel text not null references channels (slug) on delete cascade,
  day date not null,
  subscribers bigint,
  views bigint not null,
  primary key (channel, day)
);

-- 시청자 댓글. 작성자는 저장하지 않는다. 유튜브 정책대로 30일 안에 다시 확인하지 못한 댓글은 지운다.
create table video_comments (
  id text primary key,
  episode_id integer not null references episodes (id) on delete cascade,
  text text not null,
  likes integer not null,
  published_at timestamptz not null,
  fetched_at timestamptz not null default now()
);
create index video_comments_episode_idx on video_comments (episode_id);

-- 한 주(월~일)에 하나. data 는 만들 때의 숫자를 그대로 보관한다. summary 는 AI 해설(못 만들었으면 null).
create table weekly_reports (
  week_start date primary key check (extract(isodow from week_start) = 1),
  data jsonb not null,
  summary jsonb,
  created_at timestamptz not null default now()
);

alter table channels
  add column stats_at timestamptz,
  -- 마지막 수집에서 못 가져온 것과 이유. 문제없으면 null
  add column stats_note text;

alter table usage_events drop constraint usage_events_kind_check;
alter table usage_events add constraint usage_events_kind_check
  check (kind in ('script', 'ideas', 'clip_keywords', 'music_title', 'music_prompts', 'review', 'report',
                  'scene_video', 'scene_image', 'music_image', 'narration'));
