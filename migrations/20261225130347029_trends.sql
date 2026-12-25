-- 트렌드·인기 검색어 수집(src/pipeline/trends). 주제 추천에 참고로 넘기고, 나중에 트렌드 전용 채널에서도 쓴다.

-- 구글 급상승 검색어(한국). 하루에 여러 번 모아 그날(한국 날짜) 한 줄로 합친다.
create table trend_searches (
  day date not null,
  keyword text not null,
  -- 대략의 검색 횟수(구글이 "2000+" 처럼 주는 아래쪽 값)
  traffic integer not null,
  news_title text,
  news_url text,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  primary key (day, keyword)
);

-- 채널이 지켜보는 검색어와 네이버 연관 검색어의 하루치 값
create table keyword_stats (
  channel text not null references channels (slug) on delete cascade,
  day date not null,
  keyword text not null,
  -- 지켜보는 검색어면 true, 연관 검색어면 false
  watched boolean not null,
  -- 네이버 한 달 검색 횟수(PC + 모바일)
  monthly_searches integer,
  -- 지난 한 주가 그 앞 4주 평균보다 얼마나 늘었나(%)
  change_pct integer,
  primary key (channel, day, keyword)
);

-- 채널 분야에서 요즘 많이 본 남의 쇼츠. 유튜브 정책대로 30일 안에 다시 확인하지 못하면 지운다.
create table trend_videos (
  channel text not null references channels (slug) on delete cascade,
  video_id text not null,
  title text not null,
  views bigint not null,
  published_at timestamptz not null,
  fetched_at timestamptz not null default now(),
  primary key (channel, video_id)
);

-- 소스별 마지막 수집. note 는 못 가져온 이유(문제없으면 null)
create table trend_sources (
  source text primary key check (source in ('google', 'youtube', 'naver_volume', 'naver_trend')),
  collected_at timestamptz,
  note text
);

alter table channels add column trend_keywords text[] not null default '{}' check (cardinality(trend_keywords) <= 10);
update channels set trend_keywords = '{피부관리,선크림,세안,레티놀,피부장벽,여드름,비타민C세럼}' where slug = 'raccoon';
update channels set trend_keywords = '{앵무새,펭귄,참새,까치,올빼미,새소리,철새}' where slug = 'saesae';
update channels set trend_keywords = '{임신초기,임산부영양제,임산부음식,태교,입덧,출산준비}' where slug = 'ttungi';
