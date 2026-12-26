-- 자동 운전의 주제 큐: 기획안 3개를 대본까지 만들어 AI 가 비교·검증하고, 통과한 것만 줄을 세워 주기마다 하나씩 영상으로 만든다.
create table autopilot_topics (
  id integer generated always as identity primary key,
  channel text not null references channels (slug) on delete cascade,
  episode_id integer unique references episodes (id) on delete set null,
  title text not null,
  -- drafting = 대본을 쓰거나 검증하는 중, queued = 통과해 차례를 기다림, used = 영상으로 만들기 시작함, dropped = 탈락
  status text not null default 'drafting' check (status in ('drafting', 'queued', 'used', 'dropped')),
  -- AI 가 매긴 점수(1~10). 높은 것부터 만든다
  score integer check (score between 1 and 10),
  -- 통과·탈락 이유
  reason text,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index autopilot_topics_channel_idx on autopilot_topics (channel, status, id desc);

-- topic = 주제와 대본이 볼 만한지(재미·대중성·쇼츠 적합성), voice = 내레이션 파일 검사(ffmpeg)
alter table ai_reviews drop constraint ai_reviews_stage_check;
alter table ai_reviews add constraint ai_reviews_stage_check check (stage in ('topic', 'script', 'voice', 'final'));
