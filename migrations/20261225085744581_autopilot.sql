-- 자동 운전: 정한 주기마다 주제 고르기부터 예약 업로드까지 사람 없이 한 편을 만든다(src/pipeline/autopilot).
-- 채널마다 켠다(기본 꺼짐). 켜는 것이 정기 실행 비용의 승인이고, 월 한도(usd)를 넘으면 그달은 쉰다.
alter table channels
  add column autopilot boolean not null default false,
  add column autopilot_every_days integer not null default 2 check (autopilot_every_days between 1 and 7),
  -- 공개 시각(한국 시간, 시 단위)
  add column autopilot_hour integer not null default 21 check (autopilot_hour between 0 and 23),
  add column autopilot_monthly_usd integer not null default 10 check (autopilot_monthly_usd between 1 and 100),
  -- 설정을 저장한(다시 켠) 시각. 이 뒤로 연달아 실패한 횟수를 센다.
  add column autopilot_resumed_at timestamptz not null default now(),
  -- 채널 목소리(voices.ts 의 id). null 이면 설정 화면의 기본 목소리.
  add column voice_id text;

-- 지금까지 채널마다 가장 많이 또는 최근에 쓴 목소리
update channels set voice_id = 'ko-KR-Chirp3-HD-Gacrux' where slug = 'raccoon';
update channels set voice_id = 'ko-KR-Chirp3-HD-Aoede' where slug = 'saesae';

-- 자동 운전 한 번. ready = 영상까지 다 만들어 업로드만 남음, scheduled = 예약 공개로 올림.
create table autopilot_runs (
  id integer generated always as identity primary key,
  channel text not null references channels (slug) on delete cascade,
  episode_id integer references episodes (id) on delete set null,
  status text not null default 'running' check (status in ('running', 'ready', 'scheduled', 'failed')),
  progress text,
  error text,
  publish_at timestamptz not null,
  run_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index autopilot_runs_channel_idx on autopilot_runs (channel, id desc);
create index autopilot_runs_episode_idx on autopilot_runs (episode_id);

-- 사람 대신 AI 가 한 검토. stage: script = 대본, final = 완성 영상
create table ai_reviews (
  id integer generated always as identity primary key,
  episode_id integer not null references episodes (id) on delete cascade,
  stage text not null check (stage in ('script', 'final')),
  script_version integer not null,
  passed boolean not null,
  -- [{scene, severity, problem, fix}]
  issues jsonb not null default '[]',
  model text not null,
  created_at timestamptz not null default now()
);
create index ai_reviews_episode_idx on ai_reviews (episode_id, id desc);

alter table usage_events drop constraint usage_events_kind_check;
alter table usage_events add constraint usage_events_kind_check
  check (kind in ('script', 'ideas', 'clip_keywords', 'music_title', 'music_prompts', 'review',
                  'scene_video', 'scene_image', 'music_image', 'narration'));
