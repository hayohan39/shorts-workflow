-- 채널별 참고 사례: 사용자가 고른 좋은 예·피할 예. 다음 추천·대본을 만들 때 Claude 에게 같이 보낸다.
--   kind    : idea(추천 기획안·스토리 후보·하박 시나리오) / script(대본)
--   verdict : good(이런 느낌으로) / bad(이런 점은 피하기)
--   content : 저장할 때의 내용 사본(원본이 바뀌거나 지워져도 남는다)
--   note    : 왜 좋은지·왜 피할지 사용자 메모(선택)
-- 원본 하나에 사례 하나: 다시 저장하면 판정·메모·사본을 바꾼다.
create table channel_examples (
  id serial primary key,
  channel text not null references channels (slug),
  kind text not null check (kind in ('idea', 'script')),
  verdict text not null check (verdict in ('good', 'bad')),
  content text not null check (char_length(content) between 1 and 4000),
  note text not null default '' check (char_length(note) <= 300),
  idea_id integer references ideas (id) on delete set null,
  episode_id integer references episodes (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index channel_examples_idea_idx on channel_examples (idea_id) where idea_id is not null;
create unique index channel_examples_episode_idx on channel_examples (episode_id) where episode_id is not null;
create index channel_examples_channel_idx on channel_examples (channel, kind, verdict, updated_at desc);
