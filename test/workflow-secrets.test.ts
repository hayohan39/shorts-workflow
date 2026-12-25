import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Claude API 키(사용량 과금)는 쇼츠 파이프라인에만 넘긴다.
// 리뷰·자동 수정·@claude 는 구독 토큰만 쓴다: API 키를 함께 넘기면 action 이 API 키를 먼저 써서 요금이 나간다.
const dir = path.join(process.cwd(), ".github", "workflows");
const workflows = readdirSync(dir)
  .filter((name) => /\.ya?ml$/.test(name))
  .map((name) => ({ name, text: readFileSync(path.join(dir, name), "utf8") }));

describe("워크플로의 Claude 키", () => {
  it("ANTHROPIC_API_KEY 는 쇼츠를 만드는 pipeline.yml·autopilot.yml 에서만, ADMIN 키는 pipeline.yml 에서만 쓴다", () => {
    const users = (key: RegExp) => workflows.filter(({ text }) => key.test(text)).map(({ name }) => name).sort();
    expect(users(/secrets\.ANTHROPIC_API_KEY/)).toEqual(["autopilot.yml", "pipeline.yml"]);
    expect(users(/secrets\.ANTHROPIC_ADMIN_KEY/)).toEqual(["pipeline.yml"]);
  });

  it("claude-code-action 은 모두 구독 토큰을 쓰고 API 키를 받지 않는다", () => {
    const actions = workflows.filter(({ text }) => text.includes("anthropics/claude-code-action"));
    expect(actions.map(({ name }) => name).sort()).toEqual(["ci.yml", "claude-mention.yml", "claude-review.yml"]);
    for (const { name, text } of actions) {
      expect(text, name).not.toMatch(/anthropic_api_key\s*:/);
      expect(text, name).toMatch(/claude_code_oauth_token:\s*\$\{\{\s*secrets\.CLAUDE_CODE_OAUTH_TOKEN\s*\}\}/);
    }
  });
});

describe("워크플로의 유튜브 키", () => {
  const pipelineSteps = workflows.find(({ name }) => name === "pipeline.yml")!.text.split(/\n {6}- /);

  it("업로드·예약 시각 변경·성과 수집에만 넘긴다(채널별 리프레시 토큰 포함)", () => {
    const withYoutube = pipelineSteps.filter((step) => step.includes("secrets.YOUTUBE_"));
    expect(withYoutube.map((step) => step.split("\n")[0])).toEqual(["name: Run", "name: Daily stats"]);
    const lines = withYoutube[0].split("\n").filter((line) => /secrets\.YOUTUBE_/.test(line));
    expect(lines.length).toBeGreaterThanOrEqual(4);
    for (const line of lines)
      expect(line).toMatch(
        /YOUTUBE_API_KEY: .*{ inputs\.step == 'stats' && |\(inputs\.step == 'upload' \|\| inputs\.step == 'reschedule' \|\| inputs\.step == 'stats'\) && secrets\.YOUTUBE_/,
      );
    // 매일 수집에는 유튜브 키 말고 아무것도 넘기지 않는다.
    expect([...withYoutube[1].matchAll(/secrets\.(\w+)/g)].every((match) => match[1].startsWith("YOUTUBE_"))).toBe(true);
  });

  it("채널마다 토큰 Secret 을 업로드 단계에 넘긴다(channels.youtube_token_secret 과 같은 이름, test/channels.test.ts)", () => {
    const pipeline = workflows.find(({ name }) => name === "pipeline.yml")!.text;
    for (const secret of [
      "YOUTUBE_REFRESH_TOKEN_RACCOON",
      "YOUTUBE_REFRESH_TOKEN_SAESAE",
      "YOUTUBE_REFRESH_TOKEN_MUSIC",
      "YOUTUBE_REFRESH_TOKEN_TTUNGI",
    ]) {
      expect(pipeline, secret).toContain(`secrets.${secret} ||`);
      expect(pipelineSteps.find((step) => step.startsWith("name: Daily stats")), secret).toContain(`${secret}:`);
    }
    // 라쿤씨의 옛 이름은 더 넘기지 않는다.
    expect(pipeline).not.toContain("secrets.YOUTUBE_REFRESH_TOKEN ||");
  });
});

describe("자동 운전 워크플로", () => {
  const text = workflows.find(({ name }) => name === "autopilot.yml")!.text;
  const steps = text.split(/\n {6}- /);
  const secretsOf = (step: string) => [...step.matchAll(/secrets\.(\w+)/g)].map((match) => match[1]);

  it("유튜브 키는 업로드 단계에만, 제작 키는 제작 단계에만 넘긴다", () => {
    const withYoutube = steps.filter((step) => step.includes("secrets.YOUTUBE_"));
    expect(withYoutube).toHaveLength(1);
    expect(withYoutube[0]).toMatch(/^name: Publish/);
    expect(secretsOf(withYoutube[0]).every((name) => name.startsWith("YOUTUBE_"))).toBe(true);
    expect(steps.filter((step) => step.includes("secrets.GEMINI_API_KEY")).map((step) => step.split("\n")[0])).toEqual(["name: Make"]);
  });

  it("입력값을 셸 명령에 바로 끼우지 않는다", () => {
    expect(text.split("\n").filter((line) => /^\s*(- )?run:/.test(line) && line.includes("${{"))).toEqual([]);
  });
});

describe("트렌드 워크플로", () => {
  it("수집 단계에만 키를 넘기고, 비용이 드는 AI 키는 넘기지 않는다", () => {
    const steps = workflows.find(({ name }) => name === "trends.yml")!.text.split(/\n {6}- /);
    const withSecrets = steps.filter((step) => step.includes("secrets."));
    expect(withSecrets.map((step) => step.split("\n")[0])).toEqual(["name: Collect"]);
    expect([...withSecrets[0].matchAll(/secrets\.(\w+)/g)].every((match) => /^(YOUTUBE|NAVER|DATABASE)_/.test(match[1]))).toBe(true);
  });
});

describe("워크플로 문법", () => {
  // if: >- 블록 안의 "# …" 줄은 YAML 주석이 아니라 식의 일부가 되어 워크플로 전체가 무효가 된다
  // (2026-11-29 까지 claude-mention.yml 이 push 마다 "workflow file issue" 로 실패하고 @claude 가 동작하지 않았다).
  it("여러 줄 if 식 안에 # 주석이 없다", () => {
    const problems: string[] = [];
    for (const { name, text } of workflows) {
      const lines = text.split("\n");
      lines.forEach((line, index) => {
        const block = /^(\s*)if:\s*[>|][+-]?\s*$/.exec(line);
        if (!block) return;
        const indent = block[1].length;
        for (let i = index + 1; i < lines.length; i++) {
          const next = lines[i];
          if (next.trim() && next.length - next.trimStart().length <= indent) break;
          if (next.trim().startsWith("#")) problems.push(`${name}:${i + 1}`);
        }
      });
    }
    expect(problems).toEqual([]);
  });
});
