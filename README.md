# shorts-workflow

네 채널에서 생성형·편집형·음악형 쇼츠를 제작하고 검토한 뒤 유튜브 업로드와 예약을 관리하는 Next.js 대시보드.

**[현재 구현과 주요 병합](docs/status.md) · [남은 일](docs/todo.md) · [공동 작업 규칙](AGENTS.md)**

## 개발 흐름

1. Claude Code 또는 Codex가 최신 main과 열린 PR을 확인하고 작업 브랜치를 준비한다.
2. 구현과 관련 문서를 함께 갱신하고 검증 결과와 다음 작업을 [PR 양식](.github/pull_request_template.md)에 남긴다.
3. 앱 변경 시 CI가 검사와 프리뷰를 진행한다. 사용자가 검토하고 병합하면 main 검사 후 마이그레이션과 Vercel 배포가 진행된다.
   [문서 전용 변경](scripts/ci-changes.mjs)은 PR 앱 검사·프리뷰와 프로덕션 배포를 건너뛴다.
4. 진행 상황은 `node scripts/gh.mjs pr-list`와 `node scripts/gh.mjs deploys`로 확인한다.

## 로컬 개발

Node.js 24, PostgreSQL, FFmpeg와 ffprobe를 준비한다. 개발용 `DATABASE_URL`과 별도 테스트용 `TEST_DATABASE_URL`을 셸에 설정한다.
로그인에는 `DASHBOARD_PASSWORD`와 32자 이상의 `SESSION_SECRET`이 필요하다.

```bash
npm ci
npm run migrate
npm run check
npm run dev
```

`/api/health` 응답에서 `database.state`가 `ok`이고 적용된 마이그레이션 수가 맞는지 확인한다.

## 참고

- [연동 API](docs/apis.md) · [유튜브 설정](docs/youtube-setup.md) · [결정 기록](docs/decisions.md)
- [초기 기획](docs/plan.md) · [MVP 계획](docs/mvp-plan.md) · [Claude Code 세부 지침](CLAUDE.md)
