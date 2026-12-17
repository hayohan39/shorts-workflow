# 추가 무료 영상 소스 리서치

> 현재 구현은 [소스별 연동 문서](apis.md#2-무료-영상사진-소스-편집형-에피소드의-소재-찾기-클립-보관함)와 아래 [새새열매 조사](#새새열매용-야생동물-실사-영상-추가-조사)를 참고한다.

## 일반 소스 초기 조사 기록

> 2026-11-01 작성, 11-02 갱신(Pexels 신규 키 발급 중단). 연동한 소스: Pixabay · NASA · Wikimedia Commons · Internet Archive.
> 제외: 공유마당(2026-11-03 사용자 결정), Coverr(유료). 보류: Pexels(신규 키 발급 중단).
> 기준: ① 공식 API 가 있는가(스크래핑 금지) ② 상업적 이용·편집이 되는 라이선스인가 ③ 키·한도·비용 ④ 쇼츠(세로·실사)에 쓸 만한 영상이 많은가.
> 아래 수치는 검색으로 확인한 것이라, 연동하는 PR 에서 실제 응답·약관으로 다시 확인한다.

## 추천 순위

| 순위 | 소스 | 키 / 한도 | 라이선스 | 판단 |
| --- | --- | --- | --- | --- |
| — | ~~Pexels Videos API~~ | **신규 키 발급 중단**(2026-11 공식 API 페이지 "New API key issuance is currently paused") | Pexels License | 품질은 가장 좋지만 지금은 키를 받을 수 없다. 어댑터는 `claude/clips-pexels` 브랜치(#31, 닫음)에 남겨 두었다. 발급이 다시 열리면 키만 넣고 다시 연다 |
| 1 | **Europeana Search API** | 무료 키 | `reusability=open` 으로 PD·CC0·CC BY·CC BY-SA 만 걸러 받을 수 있음 | 유럽 기관의 기록 영상이라 역사·문화 주제에 좋다. 영상 비율과 API 의 영상 필터는 첫 응답으로 확인 필요 |
| 2 | **Library of Congress (loc.gov JSON API)** | 키 없음, 한도 있음(미공개) | 항목마다 권리 표기가 다름(초기 영화는 퍼블릭 도메인이 많음) | 키 없이 바로 된다. 권리 표기가 명확한 항목만 받는 보수적 판정이 필요하다 |
| 3 | **National Archives Catalog API v2** | 키 없이 조회 가능, 키는 메일로 무료 발급. 키당 월 10,000회 | 미국 연방 정부 기록은 대부분 퍼블릭 도메인(항목별 확인) | 기록 영상이 많다. API 로 영상 파일 주소를 받을 수 있는지는 확인 필요 |
| 4 | **DVIDS (미 국방부 공개 미디어)** | 무료 키(가입) | 미국 정부 저작물이라 대체로 퍼블릭 도메인이지만 약관 확인 필요. NASA 처럼 외부 크레딧은 빼야 함 | 항공·우주·재난 대응 영상이 많다. 주제가 맞을 때만 가치가 있다 |
| 5 | Smithsonian Open Access | api.data.gov 무료 키 | CC0 | 대부분 이미지라 영상은 적을 것으로 보인다. 낮은 우선순위 |

## 제외

| 소스 | 이유 |
| --- | --- |
| 공유마당 | API 명세가 로그인(키 발급) 뒤에만 공개되고, robots.txt 가 AI 에이전트의 사이트 접근과 파일 다운로드 경로를 막는다. 한국 주제에는 좋지만 2026-11-03 사용자 결정으로 제외 |
| Flickr | CC 영상은 있지만 API 를 상업적 목적으로 쓰려면 Flickr 승인이 필요하다(유료일 수 있음) |
| Coverr | 운영에서 API 를 쓰려면 유료 구독(이미 보류 결정) |
| Mixkit · Videvo · Videezy 등 | 공개 API 가 없다. 사이트 수집(스크래핑)은 약관 위반 소지가 있어 하지 않는다 |
| Unsplash · Openverse | 이미지·오디오만 있고 영상이 없다 |

## 제안

- 지금 연동한 4개(Pixabay·NASA·Wikimedia·Archive)로 먼저 써 보고, 결과가 부족한 주제가 많으면 Europeana 를 검토한다.
- Pexels 는 키 발급이 다시 열리면 #31 을 다시 연다.
- Europeana·LoC·NARA 는 역사 주제 영상을 자주 만들게 되면 검토한다(실사 B-roll 용도로는 Pexels·Pixabay 가 낫다).

## 참고

- Pexels API(신규 키 발급 중단 공지): https://www.pexels.com/api/

- Europeana `reusability`: https://pro.europeana.eu/page/apis
- loc.gov JSON API: https://libraryofcongress.github.io/data-exploration/
- NARA Catalog API: https://www.archives.gov/research/catalog/help/api-getting-started
- DVIDS API: https://api.dvidshub.net/docs
- Smithsonian Open Access: https://www.si.edu/openaccess
- Flickr API 약관: https://www.flickr.com/services/api/tos/

## 새새열매용 야생동물 실사 영상 추가 조사

새의 행동이 보이고 세로로 편집할 수 있는 짧은 영상을 우선했다. 공개 API 명세와 모의 응답으로 검증했다. 실제 검색 적중률과 다운로드 성공률은 측정 전이다.

### 구현 범위

1. **[Internet Archive](https://archive.org/advancedsearch.php)** — [어댑터](../src/pipeline/clips/sources/archive.ts)가 [검색 페이지](https://github.com/jjjake/internetarchive/blob/master/internetarchive/search.py)를 전달한다. 검색어당 최대 8건에서 보관 중인 원본과 중복 ID를 제외한 뒤 상세 조회한다. [자동 추천](../src/pipeline/clips/pool.ts)에서는 검색·상세 권리 표기가 일치하고 3~30초인 영상만 받는다. 방송·다큐 재게시물은 업로더의 권리 표기를 원본과 대조한다.
2. **[미국 국립공원청 NPS](https://www.nps.gov/subjects/developer/get-started.htm)** — [API 명세](https://github.com/nationalparkservice/nps-api-samples/blob/master/swagger.json)의 `multimedia/videos`에서 `isBRoll`, `durationMs`, `versions`로 편집용 장면과 해상도를 고른다. 명시적인 퍼블릭 도메인 표기만 받아 후보가 적을 수 있다. [기관 정책](https://www.nps.gov/aboutus/disclaimer.htm)과 개별 원본을 확인한다.
3. **[GBIF](https://techdocs.gbif.org/en/openapi/v1/occurrence)** — [공식 예시](https://github.com/gbif/pygbif/blob/master/pygbif/occurrences/search.py#L298-L302)를 참고해 [조류 동영상](https://api.gbif.org/v1/occurrence/search?taxonKey=212&mediatype=MovingImage&limit=10)을 검색한다. [미디어 자체의 권리](https://github.com/gbif/gbif-api/blob/7512b5427ae0ddc6be1d0ee3baed6987262c3a40/src/main/java/org/gbif/api/model/common/MediaObject.java)를 확인한다.
4. **[Europeana](https://pro.europeana.eu/page/apis)** — `TYPE:VIDEO`와 `reusability=open`으로 검색한다. GBIF와 마찬가지로 개별 권리와 파일 재생 시간을 확인할 수 있어야 한다.

### 특수 용도

- **[Visual WetlandBirds](https://github.com/3dperceptionlab/Visual-WetlandBirds#data)** — 연구진 소개 기준 스페인 습지 조류 13종, 행동 7종, 영상 178편. 청둥오리·물닭·까치 등의 프레임별 위치 상자와 개체 ID가 있어 화면 가장자리의 새가 세로 편집 중 잘리는 비율을 측정하기 좋다. README의 MIT 표기와 [LICENSE의 CC BY 4.0](https://github.com/3dperceptionlab/Visual-WetlandBirds/blob/00e146ed7f3b03ee5277174eab71c0b98a581cc7/LICENSE)이 다르다. [Zenodo 배포본](https://doi.org/10.5281/zenodo.14355257)의 원본 영상 조건을 확인하기 전에는 게시용 자동 수집을 보류한다.
- **[미국 어류야생동물청 USFWS](https://www.fws.gov/media)** — 철새 이동·야생동물 보호·서식지 복원 편에서 Wikimedia에 USFWS를 추가 검색한다. 기관 사이트는 직접 검토용이다. 원본에 퍼블릭 도메인 또는 편집·상업 이용 허가가 명시된 영상만 검토한다. 대량 다운로드 API는 확인하지 못했다.

### 도입 판단 방법

- [현재 편집 방식](../src/pipeline/clips/select.ts)은 30초 초과 영상에서 전체 길이의 25% 지점부터 15초를 쓴다. 긴 영상은 제목과 그 구간의 실제 장면이 다를 수 있다. 3~30초를 우선하고 긴 원본은 다음 개선으로 미리보기에서 시작점을 직접 고를 수 있도록 제안한다.
- 물총새 다이빙, 왜가리 사냥, 청둥오리 깃털 손질처럼 종과 행동을 짝지어 같은 조건으로 비교한다. 소스별 첫 20건에서 권리 확인, 다운로드, 중복 제거, 종·행동 일치, 세로 화면 적합성을 모두 통과한 신규 영상 수를 기록한다.
- 권리 근거가 명확한 퍼블릭 도메인·CC0·[CC BY](https://creativecommons.org/licenses/by/4.0/)를 우선한다. 저작자, 원본 링크, 라이선스 링크, 변경 사항을 보존한다. BY-SA는 동일조건변경허락 의무를 별도 검토하고 NC·ND·불분명한 항목은 제외한다. 배경음악도 별도 확인한다. [유튜브 재사용 콘텐츠 정책](https://support.google.com/youtube/answer/1311392?hl=ko)에 맞춰 직접 만든 해설과 행동 분석을 담는다.
