# 연결된 API 정리

> 2026-11-11 기준(main, #30 까지). 키는 모두 GitHub Secrets(Actions) 또는 Vercel 환경변수에 있고, 저장소에는 없다.
> 결정 기록은 [decisions.md](decisions.md), 영상 소스 자세한 내용은 [clips-plan.md](clips-plan.md).

## 1. 영상 제작 (유료)

| 서비스 | 앱에서 하는 일 | 대시보드에서 고르는 것 | 비용 | 키 |
| --- | --- | --- | --- | --- |
| **Claude API** (Anthropic) | ① 대본 생성(웹 검색으로 근거 조사) ② 영상 소스 검색 키워드 | 설정 → 대본 모델: Haiku 5.5(기본) · Sonnet · Opus. 키워드는 Haiku 고정 | 대본 1회 수 센트, 키워드 1회 < $0.001 | `ANTHROPIC_API_KEY` (GitHub) |
| **ManyMotions** | ① 장면 영상 ② 장면 이미지 ③ 내레이션(ElevenLabs 목소리, 선택) | 설정 → 영상·이미지 모델(목록 자동 조회). 쇼츠 → 음성 모델 eleven_v3 · multilingual_v2 를 고르면 목소리 12종 | 추천 모델 기준 영상 장면 105, 이미지 23, 내레이션 약 80크레딧. 월 한도는 설정에서 | `MANYMOTIONS_API_KEY` (GitHub) |
| **Google Gemini API** | ① 장면 영상(Omni 1.2 Flash, 720p) ② 장면·하박 이미지(Nano Banana 2, 캐릭터 참고 이미지 최대 3장). 설정 → 영상·이미지 모델에서 고를 때 | Google AI Studio 에서 키 발급, 선불 크레딧 충전 | 영상 초당 약 $0.07(5초 장면 $0.35), 이미지 장당 약 $0.10(9:16 2K) | `GEMINI_API_KEY` (GitHub) |
| **Google Cloud Text-to-Speech** | 내레이션(기본, Chirp 3 HD) · 목소리 미리 듣기 샘플(설정에서 한 번, 약 700자) | 쇼츠·설정 → 음성 모델 Chirp 3 HD, 한국어 목소리 30종 | 월 100만 자 무료(쇼츠 한 편 약 400자). 넘을 것 같으면 만들지 않는다 | `GOOGLE_TTS_API_KEY` (GitHub) |

- 추천(기본) 모델: 영상 Kling 3.0 Standard · 이미지 Seedream 4.5 · 음성 ElevenLabs v3 (`src/pipeline/recommended.ts`).
- 잔여 크레딧·모델 목록은 매일 03:17 KST 자동 조회, 설정 화면에서 새로 고칠 수 있다.

**Google 음성 키 만들기** (한 번만)

1. [Google Cloud 콘솔](https://console.cloud.google.com/)에서 프로젝트를 만든다(예: `shorts-workflow`).
2. 결제 계정을 연결한다(무료 한도 안이면 청구되지 않는다). 결제 → 예산 및 알림에서 예산 알림(예: $1)을 걸어 두면 안심이다.
3. API 및 서비스 → 라이브러리 → **Cloud Text-to-Speech API** 사용 설정.
4. API 및 서비스 → 사용자 인증 정보 → API 키 만들기 → 키 제한: **API 제한사항 = Cloud Text-to-Speech API** 만.
5. GitHub 저장소 → Settings → Secrets and variables → Actions → `GOOGLE_TTS_API_KEY` 로 등록.

## 2. 무료 영상·사진 소스 (편집형 에피소드의 소재 찾기, 클립 보관함)

| 소스 | 소재 | 라이선스 | 키 |
| --- | --- | --- | --- |
| **Pixabay** | 일반 스톡 실사 영상·사진(사진은 긴 변 1280px) | Pixabay Content License | `PIXABAY_API_KEY` (GitHub) |
| **NASA** | 우주·지구·로켓 | 저작권 없음(외부 촬영자 표기 항목 제외) | 없음 |
| **Wikimedia Commons** | 자연·도시·기록 영상·사진(사진은 1440px) | CC0 · PD · CC BY · CC BY-SA | 없음 |
| **Internet Archive** | 기록 영상·옛 필름 | CC0 · PD · CC BY · CC BY-SA(업로더 표기 기준) | 없음 |
| **iNaturalist** | 동식물 관찰 사진(새 사진이 많음, 연구 등급만) | **CC0 · CC BY · CC BY-SA 사진만** (대부분인 CC BY-NC 는 제외) | 없음 |

- 흐름: [수집] → 60~120초 분량 추천(사진 한 장 = 5초) → [교체] → [채택](영상은 mp4, 사진은 JPEG 로 Blob 저장) → 에피소드 장면에 넣기(그 장면은 크레딧 0, 사진은 천천히 확대·이동).
- 라이선스는 상업적 이용·편집이 되는 것만: 어댑터에서 거르고, 저장·채택·장면 넣기 전에 다시 확인하고(`isCommercialUse`), DB 체크 제약이 마지막으로 막는다.
- 출처 표기 자동 생성, CC BY-SA 가 섞이면 경고. 매일 새벽 편집형 채널(새새 열매)의 소재 풀을 채운다(클립 보관함에서 켜기·끄기, 무료, 2026-12-10~ 태그 기반 수집 대체).
- 제외: 공유마당, Coverr(유료). 보류: Pexels(신규 키 발급 중단 — 다시 열리면 #31 을 다시 연다).

## 3. 운영용 연결

| 연결 | 용도 | 키·설정 |
| --- | --- | --- |
| **Vercel Blob** | 장면·내레이션·완성 영상·채택 클립 저장(Hobby 무료 1GB) | `BLOB_READ_WRITE_TOKEN` (GitHub) |
| **Neon Postgres** | DB | `DATABASE_URL` (Vercel·GitHub), `NEON_API_KEY` (프리뷰 DB 복제, GitHub) |
| **GitHub Actions** | 대시보드 버튼 → 작업 실행(workflow_dispatch) | `GITHUB_DISPATCH_TOKEN` (Vercel) |
| **Anthropic Admin API** | 이번 달 Claude 실제 청구 비용(선택) | `ANTHROPIC_ADMIN_KEY` (GitHub) |
| **Vercel 배포 · Claude 리뷰** | merge 후 배포, PR 리뷰·자동 수정·`@claude` (Claude 구독 사용, API 요금 없음) | `VERCEL_TOKEN` 등, `CLAUDE_CODE_OAUTH_TOKEN` (GitHub) |
| 대시보드 로그인 | 비밀번호 1개 + 서명 쿠키 | `DASHBOARD_PASSWORD`, `SESSION_SECRET` (Vercel) |
| **가사 맞추기 (오픈소스)** | 하박 가사 줄별 시각: Demucs(보컬 분리) + faster-whisper(받아쓰기). Actions 안에서 CPU 로, 무료. 모델은 Hugging Face·Meta 에서 받아 캐시 | 없음 |
| **YouTube Data API** | 자동 업로드(공개·일부 공개·비공개·예약), 무료 | `YOUTUBE_CLIENT_ID` · `YOUTUBE_CLIENT_SECRET` · 채널별 리프레시 토큰(`YOUTUBE_REFRESH_TOKEN_RACCOON`, `_SAESAE`, `_MUSIC`, `_TTUNGI`) (GitHub, [설정](youtube-setup.md)) |
