-- 내레이션 목소리 미리 듣기(Google Chirp 3 HD). 목소리마다 같은 한국어 문장을 읽은 샘플을 한 번 만들어 둔다.
-- 문장(text)이 바뀌면 다시 만든다. chars 는 Google 무료 한도(월 100만 자) 계산에 들어간다.
create table voice_samples (
  voice_id text primary key,
  url text not null,
  text text not null,
  chars integer not null check (chars >= 0),
  created_at timestamptz not null default now()
);
