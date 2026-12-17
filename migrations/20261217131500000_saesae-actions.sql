-- 기존 검색어와 수집 페이지를 유지하며 설정 화면의 한도 안에서만 추가한다.
with actions as (
  select keyword, n from unnest(array[
    'kingfisher diving', 'weaver bird building nest', 'starling murmuration',
    'owl hunting', 'bird camouflage', 'crow using tools', 'penguin sliding',
    'hummingbird hovering', 'bird dust bath', 'puffin carrying fish',
    'woodpecker drilling', 'baby bird first flight', 'eagle catching fish',
    'bird migration', 'heron fishing', 'crane bird dancing', 'bird preening',
    'albatross takeoff', 'ducklings swimming', 'pelican diving'
  ]) with ordinality as a(keyword,n)
)
insert into pool_keywords (channel, keyword)
select 'saesae', keyword from actions
where not exists (select 1 from pool_keywords p where p.channel = 'saesae' and p.keyword = actions.keyword)
order by n limit (select greatest(0, 100 - count(*)) from pool_keywords where channel = 'saesae');
