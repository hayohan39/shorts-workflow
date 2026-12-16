-- 하박 기본값을 그대로 쓰는 경우만 새 버전으로 갱신한다. 사용자 편집과 이전 버전은 보존한다.
with defaults (name, body, suffix) as (values
  ('ideas:music', '- 채널 "하박": 누구나 겪는 일상 속 "말이 많아지는 순간"을 chill 한 랩이나 노래로 바꾸는 음악 쇼츠 채널.
- 예: 맥도날드에서 요즘 유행하는 랩으로 빅맥세트·제로콜라·오레오 맥플러리 주문하기,
  분식집에서 쌀떡볶이 1인분·오뎅 2개·김말이·야채튀김 주문하기,
  중식당에 전화해 10명 송년회 룸 예약·콜키지·베이징덕 문의하기.', '
- 시청자가 "아 이거 나도 해 봤는데" 하고 웃을 수 있는 재치 있는 상황과 디테일을 좋아한다.'),
  ('주문 랩', '가게·카운터·키오스크·드라이브스루 등에서 여러 메뉴를 한 번에 주문하는 상황. 메뉴 이름·개수·옵션(사이즈, 맵기, 얼음 빼고 등)이 그대로 가사가 된다.', ' 주문이 꼬이거나 마지막에 하나 더 추가하는 식의 재치 포인트를 넣는다.'),
  ('문의·예약 랩', '전화나 메시지로 예약하거나 이것저것 묻는 상황(식당 단체 예약, 미용실·병원 예약, 숙소 문의, 배달 문의 등). 인원·날짜·시간·요청 사항·가격 질문이 가사가 된다.', ' 질문이 꼬리에 꼬리를 무는 재미를 살린다.'),
  ('일상 말하기 송', '주문·예약 말고도 일상에서 말을 꽤 길게 해야 하는 상황(미용실에서 원하는 머리 설명, 택배 기사님께 부탁, 중고거래 네고, 관리사무소 민원, 회사에서 점심 메뉴 정하기 등).', ' 공감 가는 디테일과 소소한 반전을 넣는다.')
), targets as (
  select case when d.name = 'ideas:music' then d.name else 'ideas:category:' || c.id end as key,
         d.body, d.suffix
  from defaults d
  left join channel_categories c on c.channel = 'music' and c.name = d.name
)
insert into prompts (key, version, body)
select t.key, 2, t.body
from targets t
join prompts p on p.key = t.key and p.version = 1 and p.body = t.body || t.suffix
where not exists (select 1 from prompts newer where newer.key = t.key and newer.version > 1);
