<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Claude Code와 Codex의 공동 작업 규칙

Claude Code는 CLAUDE.md의 @AGENTS.md 참조로, Codex는 이 파일에서 같은 규칙을 읽는다.

### 시작할 때

1. `git status -sb`로 사용자의 수정과 현재 브랜치를 확인한다. `git fetch origin main` 후
   `git log origin/main --first-parent -10 --oneline`과 `node scripts/gh.mjs pr-list`로 병합분과 진행 중인 작업을 구분한다.
   조회할 수 없으면 확인한 커밋과 한계를 밝힌다.
2. [현재 구현](docs/status.md), [남은 일](docs/todo.md), [결정 기록](docs/decisions.md) 순서로 읽는다.
   현황 문서의 기준점 이후 병합분과 관련 코드·테스트·워크플로를 대조한다. 충돌하면 현재 동작은 코드로, 변경 이유는 PR과 결정 기록으로 확인한다.
3. 새 작업은 최신 main에서 한 목적당 한 브랜치로 시작한다(Claude Code는 claude/, Codex는 codex/, 지정 브랜치 우선).
   겹치는 PR은 본문과 변경 파일을 먼저 확인한다. 이어받기로 한 작업은 해당 브랜치의 최신 커밋과 자동 수정분을 확인한다.
   다른 세션의 작업을 덮어쓰거나 중복 PR을 만들지 않는다.

### 같은 변경에서 인계할 때

- 동작·구조가 달라지면 [현황](docs/status.md)의 관련 부분을 고치고, 완료한 일은 [할 일](docs/todo.md)에서 정리한다.
  미완료 항목에는 증상과 다음 확인 방법을 적는다. API·환경변수는 [연동 문서](docs/apis.md), 중요한 선택과 이유는 [결정 기록](docs/decisions.md)에 남긴다.
- 현황의 병합 기준점은 실제로 검토한 main 커밋까지만 옮긴다. 아직 병합되지 않은 작업의 담당·범위·검증 결과·다음 행동은 PR 본문에 남긴다.
  PR이 없으면 세션 최종 보고에 브랜치와 함께 적는다. PR·CI·배포 상태는 매번 다시 조회한다.
- [품질 기준](.github/review/quality.md)으로 변경분을 검토하고 `npm run check`를 실행한다. DB 변경은 로컬 DB에서 마이그레이션도 검증한다.
  적용된 마이그레이션은 수정하지 않는다. 문서 링크와 명령도 확인하고 미실행 검증은 구분한다.
- 비밀값은 기록하지 않는다. 새 비용·인프라와 외부 공개 작업은 사용자 승인 범위를 확인한다. 병합은 사용자가 직접 한다.
