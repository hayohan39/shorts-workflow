# 연결된 API 정리

> [현재 구현](status.md)의 연동 목록이다. 아래 키 이름은 필요한 설정이며 운영 환경의 등록 여부는 별도로 확인한다.
> 결정 기록은 [decisions.md](decisions.md), 영상 소스 자세한 내용은 [clips-plan.md](clips-plan.md).

## 1. 영상 제작 (유료)

| 서비스 | 앱에서 하는 일 | 대시보드에서 고르는 것 | 비용 | 키 |
| --- | --- | --- | --- | --- |
| **Claude API** (Anthropic) | ① 대본 생성(웹 검색으로 근거 조사) ② 영상 소스 검색 키워드 ③ 기획안·하박 이미지 프롬프트 등 | 설정 → 대본 모델: Haiku 5.5(기본) · Sonnet · Opus. 추천 등은 보조 모델 설정 사용 | 대본 1회 수 센트, 키워드 1회 < $0.001 | `ANTHROPIC_API_KEY` (GitHub) |
| **Google Gemini API** | ① 기존 혼합 대본의 장면 영상(Omni 1.2 Flash, 720p) ② 장면·하박 이미지(Nano Banana 3, 캐릭터 참고 이미지 최대 3장) | Google AI Studio 에서 키 발급, 선불 충전. 설정의 영상·이미지 모델은 이 둘뿐 | 영상 초당 약 $0.07(5초 장면 $0.35), 이미지 출력 장당 $0.0504(9:16 2K) | `GEMINI_API_KEY` (GitHub) |
| **Google Cloud Text-to-Speech** | 내레이션(기본, Chirp 3 HD) · 목소리 미리 듣기 샘플(설정에서 한 번, 약 700자) | 쇼츠·설정 → 음성 모델 Chirp 3 HD, 한국어 목소리 30종 | 월 100만 자 무료(쇼츠 한 편 약 400자). 넘을 것 같으면 만들지 않는다 | `GOOGLE_TTS_API_KEY` (GitHub) |

- [Nano Banana 3 표준 단가](https://aistudio.google.com/docs/models/gemini-nano-banana-3)는 2K 이미지 출력 장당 $0.0504다. 텍스트·참조 이미지 입력은 100만 토큰당 $1.50, 텍스트·추론 출력은 100만 토큰당 $7.50이며 이미지 장당 예상치에는 포함하지 않는다.
- 새 생성형 대본은 이미지 전용이다. Gemini 키는 요청 헤더에만 넣고 자동 리디렉션을 차단한다. 기존 영상 결과의 다운로드 주소도 `https://generativelanguage.googleapis.com` 출처로 제한한다.
- 기본 모델: 영상 Gemini Omni 1.2 Flash · 이미지 Gemini Nano Banana 3 (`src/pipeline/providers/gemini.ts`) · 음성 Chirp 3 HD.
- 사용량 탭은 [usage_events 기록](../src/pipeline/usage.ts)을 기간별로 집계한다. 토큰·생성량과 예상 비용은 기록된 호출 기준이며 실제 청구액과 다를 수 있다.
- 장면 생성 비용은 생성물마다 예상 달러로 남고, 대시보드 첫 화면에 이번 달 합계가 나온다. 실제 청구는 AI Studio 사용량 화면.
- Claude 모델 목록·실제 비용은 매일 03:17 KST 자동 조회, 설정 화면에서 새로 고칠 수 있다.
- 2026-12-11 ManyMotions(장면 생성·ElevenLabs 내레이션)는 뺐다([decisions.md](decisions.md)).

**Google 음성 키 만들기** (한 번만)

1. [Google Cloud 콘솔](https://console.cloud.google.com/)에서 프로젝트를 만든다(예: `shorts-workflow`).
2. 결제 계정을 연결한다(무료 한도 안이면 청구되지 않는다). 결제 → 예산 및 알림에서 예산 알림(예: $1)을 걸어 두면 안심이다.
3. API 및 서비스 → 라이브러리 → **Cloud Text-to-Speech API** 사용 설정.
4. API 및 서비스 → 사용자 인증 정보 → API 키 만들기 → 키 제한: **API 제한사항 = Cloud Text-to-Speech API** 만.
5. GitHub 저장소 → Settings → Secrets and variables → Actions → `GOOGLE_TTS_API_KEY` 로 등록.

### 트렌드 키 만들기

둘 다 선택이다. 없으면 그 소스만 건너뛴다. 받은 값은 GitHub 저장소 → Settings → Secrets and variables → Actions 에 넣는다(채팅·문서에 붙여 넣지 않는다).

**한 달 검색량·연관 검색어** (네이버 검색광고)

1. [네이버 검색광고](https://searchad.naver.com/)에 광고주로 가입한다. 광고를 집행하지 않아도 된다.
2. 도구 → **API 사용 관리** → 네이버 검색광고 API 서비스 신청 → 라이선스 발급.
3. 액세스라이선스 → `NAVER_AD_API_KEY`, 비밀키 → `NAVER_AD_SECRET_KEY`, CUSTOMER_ID → `NAVER_AD_CUSTOMER_ID`.

**검색 추이** (네이버 클라우드 NAVER API HUB)

1. [네이버 클라우드](https://www.ncloud.com/)에 가입하고 콘솔에서 **NAVER API HUB** 이용을 신청한다. 2026-07-31 부터 네이버 개발자센터에서는 새로 신청할 수 없다.
2. Application 을 등록하면서 **검색어 트렌드**를 고른다.
3. Client ID → `NAVER_TREND_CLIENT_ID`, Client Secret → `NAVER_TREND_CLIENT_SECRET`.
- 지금은 한시적으로 무료이고 한 달 5만 번까지다(우리는 하루 5번 안팎). 유료로 바뀌는지는 [공식 안내](https://guide.ncloud-docs.com/docs/apihub-overview)를 확인한다.

## 2. 무료 영상·사진 소스 (편집형 에피소드의 소재 찾기, 클립 보관함)

| 소스 | 소재 | 라이선스 | 키 |
| --- | --- | --- | --- |
| **[Pexels](https://www.pexels.com/api/)** | 영상·사진, 새새 열매 풀 포함 | [Pexels License](https://www.pexels.com/license/) | `PEXELS_API_KEY` (GitHub Actions Secret, 선택) |
| **[Openverse](https://api.openverse.org/)** | Flickr 사진, 새새 열매 풀 포함 | CC0 · CC BY · CC BY-SA | 없음 (익명 호출 한도 적용) |
| **Pixabay** | 일반 스톡 실사 영상·사진(사진은 긴 변 1280px) | Pixabay Content License | `PIXABAY_API_KEY` (GitHub) |
| **NASA** | 우주·지구·로켓 | 저작권 없음(외부 촬영자 표기 항목 제외) | 없음 |
| **Wikimedia Commons** | 자연·도시·기록 영상·사진(사진은 1440px) | CC0 · PD · CC BY · CC BY-SA | 없음 |
| **Internet Archive** | 일반 검색과 새새 열매 풀(3~30초) | CC0 · PD · CC BY, 일반 검색만 CC BY-SA 추가 허용 | 없음 |
| **[GBIF](https://techdocs.gbif.org/en/openapi/v1/occurrence)** | 동영상 관찰 기록, 풀에서는 조류만 | 첨부 영상별 CC0 · PD · CC BY | 없음 |
| **[미국 국립공원청 NPS](https://www.nps.gov/subjects/developer/get-started.htm)** | MP4, 편집용 보조 영상 우선 | 크레딧에 Public Domain이 명시된 경우만 | `NPS_API_KEY` (선택) |
| **[Europeana](https://pro.europeana.eu/page/apis)** | 공개 기록 영상 | 단일 권리 표기 CC0 · PD · CC BY | `EUROPEANA_API_KEY` (선택) |
| **iNaturalist** | 동식물 관찰 사진(새 사진이 많음, 연구 등급만) | **CC0 · CC BY · CC BY-SA 사진만** (대부분인 CC BY-NC 는 제외) | 없음 |

- 흐름: [수집] → 60~120초 분량 추천(사진 한 장 = 5초) → [교체] → [채택](영상은 mp4, 사진은 JPEG 로 저장소(R2)에 저장) → 에피소드 장면에 넣기(새새 열매는 자동 추적·수동 보정 또는 전체 표시).
- 라이선스는 상업적 이용·편집이 되는 것만: 어댑터에서 거르고, 저장·채택·장면 넣기 전에 다시 확인하고(`isCommercialUse`), DB 체크 제약이 마지막으로 막는다.
- 출처 표기 자동 생성, CC BY-SA 가 섞이면 경고. 매일 새벽 편집형 채널(새새 열매)의 소재 풀을 채운다(클립 보관함에서 켜기·끄기, 무료, 2026-12-10~ 태그 기반 수집 대체).
- 제외: 공유마당, Coverr(유료).

- GitHub 저장소의 Settings → Secrets and variables → Actions → New repository secret에서 NPS·Europeana 키를 각각 등록한다. 등록한 소스만 활성화된다. [워크플로](../.github/workflows/pipeline.yml)의 소재 검색·스토리 추천·매일 수집에서만 검색 API의 `X-Api-Key` 헤더로 보낸다. 앱 서버와 영상 파일 요청에는 넘기지 않는다.
- GBIF와 Europeana는 [허용된 배포처](../src/pipeline/clips/sources/video-file.ts)의 고정 HTTPS MP4만 받는다. 키워드당 각 4개까지 파일 앞쪽 512 KiB, 필요하면 뒤쪽 512 KiB에서 길이를 읽는다. 리디렉션, 길이 미확인, 300 MiB 초과, 저작자 없는 CC BY는 제외한다. NPS도 채택할 때 같은 주소·크기 검사를 거친다.
- 미국 어류야생동물청 관련 영상은 조류 검색어에 `USFWS`를 붙여 Wikimedia에서 추가 검색한다. 같은 파일은 같은 ID로 관리한다. [조사 기록과 검증 기준](clips-sources-research.md#새새열매용-야생동물-실사-영상-추가-조사)을 참고한다.
- Pexels는 키가 없으면 건너뛴다. 2026년 11월 신규 발급 중단 이력이 있어 등록 전 공식 사이트에서 발급 가능 여부와 [API 조건](https://www.pexels.com/api/documentation/)을 확인한다. 원본을 그대로 재판매하거나 재배포하지 않는다.
- Openverse는 원본 페이지에서 작성자와 라이선스를 재확인한다.

새새 열매 탐지는 별도 키 없이 클립 채택 작업에서만 실행한다. 로컬 확인은 저장소 루트에서 `npm ci --prefix scripts/birds --ignore-scripts --no-audit` 후 `node scripts/birds/detect.mjs <변환한 mp4 파일> video` 또는 `node scripts/birds/detect.mjs <사진 파일> image`로 한다. FFmpeg가 필요하다. 출력은 시점별로 감지된 새의 좌상단과 우하단 좌표(0~1) 목록이다.

## 3. 운영용 연결

| 연결 | 용도 | 키·설정 |
| --- | --- | --- |
| **Cloudflare R2** | 장면·내레이션·완성 영상·채택 클립·캐릭터 이미지 저장(10GB 까지 무료, 넘으면 1GB 당 월 $0.0185) | `R2_ACCOUNT_ID` · `R2_ACCESS_KEY_ID` · `R2_SECRET_ACCESS_KEY` · `R2_PUBLIC_URL` (GitHub 와 Vercel 둘 다, [만들기](#파일-저장소r2-만들기)) |
| **Neon Postgres** | DB | `DATABASE_URL` (Vercel·GitHub), `NEON_API_KEY` (프리뷰 DB 복제, GitHub) |
| **GitHub Actions** | 대시보드 버튼 → 작업 실행(workflow_dispatch) | `GITHUB_DISPATCH_TOKEN` (Vercel) |
| **Anthropic Admin API** | 이번 달 Claude 실제 청구 비용(선택) | `ANTHROPIC_ADMIN_KEY` (GitHub) |
| **Vercel 배포 · Claude 리뷰** | merge 후 배포, PR 리뷰·자동 수정·`@claude` (Claude 구독 사용, API 요금 없음) | `VERCEL_TOKEN` 등, `CLAUDE_CODE_OAUTH_TOKEN` (GitHub) |
| 대시보드 로그인 | 비밀번호 1개 + 서명 쿠키 | `DASHBOARD_PASSWORD`, `SESSION_SECRET` (Vercel) |
| **가사 맞추기 (오픈소스)** | 하박 가사 줄별 시각: Demucs(보컬 분리) + faster-whisper(받아쓰기). Actions 안에서 CPU 로, 무료. 모델은 Hugging Face·Meta 에서 받아 캐시 | 없음 |
| **YouTube Data API** | 자동 업로드(공개·일부 공개·비공개·예약), 무료 | `YOUTUBE_CLIENT_ID` · `YOUTUBE_CLIENT_SECRET` · 채널별 리프레시 토큰(`YOUTUBE_REFRESH_TOKEN_RACCOON`, `_SAESAE`, `_MUSIC`, `_TTUNGI`) (GitHub, [설정](youtube-setup.md)) |
| **YouTube 성과 조회** | 매일 조회·좋아요·댓글 수, 구독자(Data API), 평균 시청 비율(Analytics API), 댓글 내용. 무료 | 업로드 키와 같음. 댓글 내용만 `YOUTUBE_API_KEY` (GitHub, 선택, [설정](youtube-setup.md#성과-수집)) |
| **트렌드 수집** | 구글 급상승 검색어(키 없음, 공식 API 아님), 유튜브 인기 쇼츠(업로드 키), 네이버 한 달 검색량·연관 검색어(검색광고), 네이버 검색 추이(API HUB). 무료 | `NAVER_AD_API_KEY` · `NAVER_AD_SECRET_KEY` · `NAVER_AD_CUSTOMER_ID`, `NAVER_TREND_CLIENT_ID` · `NAVER_TREND_CLIENT_SECRET` (GitHub, 선택, [발급](#트렌드-키-만들기)) |

## 파일 저장소(R2) 만들기

1. [Cloudflare](https://dash.cloudflare.com) 에 가입하고 왼쪽 메뉴의 **R2** 에서 R2 를 시작한다.
2. **Create bucket** → 이름은 반드시 `shorts-workflow`.
3. 버킷의 **Settings → Public Development URL**(r2.dev)을 켠다. 나온 `https://pub-….r2.dev` 주소가 `R2_PUBLIC_URL` 이다.
4. 같은 화면의 **CORS Policy** 에 아래를 넣는다(브라우저에서 캐릭터 이미지·음원을 올릴 때 필요하다. 올릴 권한은 15분짜리 서명 주소로 따로 막는다).

   ```json
   [{ "AllowedOrigins": ["*"], "AllowedMethods": ["PUT"], "AllowedHeaders": ["content-type"], "MaxAgeSeconds": 3600 }]
   ```

5. R2 첫 화면의 **Manage API tokens** → 토큰 만들기 → 권한 **Object Read & Write**, 버킷은 `shorts-workflow` 만. 나온 Access Key ID 와 Secret Access Key 가 `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` 다(비밀 키는 한 번만 보인다).
6. Account ID 는 R2 첫 화면에 있다 → `R2_ACCOUNT_ID`.
7. 네 값을 **GitHub → Settings → Secrets and variables → Actions** 와 **Vercel → 프로젝트 → Settings → Environment Variables** 양쪽에 같은 이름으로 넣는다. Vercel 은 다음 배포부터 적용된다.

r2.dev 주소는 요청이 아주 많으면 느려질 수 있다(Cloudflare 는 개발용이라고 안내한다). 혼자 쓰는 대시보드와 Actions 에는 충분하다. 나중에 도메인을 연결하면 `R2_PUBLIC_URL` 만 바꾸고 DB 의 옛 주소를 새 주소로 고치는 마이그레이션을 넣는다.
