-- 사용량 기록(통계 탭). 유료 API 를 한 번 부를 때마다 한 줄: Claude 응답 1회, Gemini 장면 1개, 내레이션 1개.
--   kind     무슨 작업인가(대본·추천·장면 영상 …)
--   units    토큰으로 세지 않는 생성물의 양: 영상은 초, 이미지는 장, 내레이션은 글자
--   usd      단가로 계산한 예상 비용(실제 청구와 조금 다를 수 있다). 모르면 null
-- 토큰 칸이 null 이면 "기록하지 않았음"(이 표 이전의 기록을 옮긴 줄).
-- 에피소드·채널을 지워도 비용 기록은 남긴다(on delete set null).
create table usage_events (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  kind text not null check (kind in ('script', 'ideas', 'clip_keywords', 'music_title', 'music_prompts',
                                     'scene_video', 'scene_image', 'music_image', 'narration')),
  provider text not null check (provider in ('anthropic', 'gemini', 'google_tts')),
  model text,
  channel text references channels (slug) on delete set null,
  episode_id integer references episodes (id) on delete set null,
  input_tokens bigint check (input_tokens >= 0),
  output_tokens bigint check (output_tokens >= 0),
  cache_read_tokens bigint check (cache_read_tokens >= 0),
  cache_write_tokens bigint check (cache_write_tokens >= 0),
  web_searches integer not null default 0 check (web_searches >= 0),
  units numeric(12, 2) check (units >= 0),
  usd numeric(12, 6) check (usd >= 0)
);
create index usage_events_created_idx on usage_events (created_at);

-- 지금까지 남아 있던 기록을 옮긴다(한 번만). 대본은 토큰까지, 나머지는 비용만 남아 있었다.
insert into usage_events (created_at, kind, provider, model, channel, episode_id, input_tokens, output_tokens,
                          web_searches, usd)
select s.created_at, 'script', 'anthropic', s.model, e.channel, s.episode_id,
       (s.usage->>'inputTokens')::bigint, (s.usage->>'outputTokens')::bigint,
       coalesce((s.usage->>'webSearches')::int, 0),
       case when jsonb_typeof(s.usage->'costUsd') = 'number' then (s.usage->>'costUsd')::numeric end
  from scripts s join episodes e on e.id = s.episode_id
 where s.source = 'generated' and s.usage is not null;

insert into usage_events (created_at, kind, provider, model, channel, usd)
select coalesce(finished_at, created_at), 'ideas', 'anthropic', model, channel, cost_usd
  from idea_runs where cost_usd is not null;

insert into usage_events (created_at, kind, provider, channel, episode_id, usd)
select c.created_at, 'clip_keywords', 'anthropic', e.channel, c.episode_id, c.keyword_cost_usd
  from clip_collections c left join episodes e on e.id = c.episode_id
 where c.keyword_cost_usd is not null;

insert into usage_events (created_at, kind, provider, channel, episode_id, usd)
select t.updated_at, 'music_prompts', 'anthropic', e.channel, t.episode_id, (t.image_plan->>'costUsd')::numeric
  from music_tracks t join episodes e on e.id = t.episode_id
 where jsonb_typeof(t.image_plan->'costUsd') = 'number';

-- Gemini 장면: 영상은 초당 $0.07 로 계산했으니 비용으로 초를 되찾는다. 하박 이미지는 meta.planVersion 이 있다.
insert into usage_events (created_at, kind, provider, model, channel, episode_id, units, usd)
select a.created_at,
       case when a.kind = 'video' then 'scene_video' when a.meta ? 'planVersion' then 'music_image' else 'scene_image' end,
       'gemini', a.model, e.channel, a.episode_id,
       case when a.kind = 'video' then round((a.meta->>'costUsd')::numeric / 0.07) else 1 end,
       (a.meta->>'costUsd')::numeric
  from assets a join episodes e on e.id = a.episode_id
 where jsonb_typeof(a.meta->'costUsd') = 'number' and a.kind in ('video', 'image');

-- 내레이션(Google Chirp 3 HD): 월 무료 글자 수 안에서만 만들어 비용은 0, 글자 수를 남긴다.
insert into usage_events (created_at, kind, provider, model, channel, episode_id, units, usd)
select a.created_at, 'narration', 'google_tts', a.model, e.channel, a.episode_id, (a.meta->>'chars')::numeric, 0
  from assets a join episodes e on e.id = a.episode_id
 where a.kind = 'voice' and a.meta->>'provider' = 'google' and jsonb_typeof(a.meta->'chars') = 'number';
