import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { finishUploadText, LIMITS } from "@/pipeline/youtube/metadata";
import { reviewChecks } from "@/pipeline/youtube/review";
import { createMigratedSchema, testDatabaseUrl } from "./helpers/db";

const text = {
  title: "PDRN 이 뭐길래",
  description: "연어에서 얻은 성분입니다.\n\n#PDRN #피부",
  tags: ["PDRN", "피부"],
  synthetic: true,
};
const base = { seconds: 42.3, text, clips: 0, shareAlike: false, pinnedComment: "" };
const byLabel = (checks: ReturnType<typeof reviewChecks>) => Object.fromEntries(checks.map((check) => [check.label, check]));

describe("올리기 전 확인 목록", () => {
  it("길이·제목·설명·AI 표시·고정 댓글을 업로드 값으로 정한다", () => {
    const checks = byLabel(reviewChecks(base));
    expect(checks["길이"]).toMatchObject({ state: "ok", detail: "42.3초 · 50초 이하" });
    expect(checks["제목"].detail).toBe(`${[...text.title].length}/${LIMITS.title}자`);
    expect(checks["설명·태그"].detail).toContain("해시태그 2개 · 태그 2개");
    expect(checks["AI 생성 표시"].detail).toContain("합성된 콘텐츠");
    expect(checks["고정 댓글"].state).toBe("info");
    // 클립을 안 썼으면 출처 줄이 없다
    expect(checks["출처"]).toBeUndefined();
  });

  it("1분을 넘거나 설명이 잘리거나 동일조건 클립이 있으면 경고한다", () => {
    const checks = byLabel(
      reviewChecks({
        ...base,
        seconds: 61,
        text: finishUploadText({ title: "긴 설명", description: "가".repeat(2000), tags: ["피부"], synthetic: false }),
        clips: 2,
        shareAlike: true,
        pinnedComment: "여러분은 어떻게 쓰세요?",
      }),
    );
    expect(checks["길이"].state).toBe("warn");
    expect(checks["설명"].state).toBe("warn");
    // 원래 "…"로 끝나는 짧은 설명은 잘린 게 아니다
    expect(byLabel(reviewChecks({ ...base, text: { ...text, description: "다음 편에서 계속…" } }))["설명·태그"].state).toBe("ok");
    expect(checks["출처"].state).toBe("warn");
    expect(checks["AI 생성 표시"].detail).toBe("표시하지 않고 올립니다");
    expect(checks["고정 댓글"].state).toBe("ok");
    expect(byLabel(reviewChecks({ ...base, clips: 3 }))["출처"]).toMatchObject({ state: "ok" });
    // 하박은 음원 전체(3분까지)가 길이다
    expect(byLabel(reviewChecks({ ...base, seconds: 150, maxSeconds: 180 }))["길이"]).toMatchObject({ state: "ok", detail: "150.0초 · 3분 이하" });
    expect(byLabel(reviewChecks({ ...base, seconds: 190, maxSeconds: 180 }))["길이"].state).toBe("warn");
    // 합성 기록에 길이가 없으면(0초) 통과시키지 않는다
    expect(byLabel(reviewChecks({ ...base, seconds: 0 }))["길이"].state).toBe("warn");
  });
});

describe.skipIf(!testDatabaseUrl)("고정 댓글 초안 (실제 DB)", () => {
  let drop: () => Promise<void>;

  beforeAll(async () => {
    const schema = await createMigratedSchema("pinned_comment");
    drop = schema.drop;
    process.env.DATABASE_URL = schema.url;
  });

  afterAll(async () => {
    const { getPool } = await import("@/lib/db");
    await getPool().end();
    await drop();
  });

  it("다듬어 저장하고, 너무 길거나 없는 에피소드면 거절한다", async () => {
    const { createEpisode, getEpisode, setPinnedComment, EpisodeNotFoundError, PINNED_COMMENT_MAX } =
      await import("@/pipeline/episodes");
    const episode = await createEpisode({ topic: "PDRN", outline: "" });
    expect(episode.pinnedComment).toBe("");

    await setPinnedComment(episode.id, "  여러분은 어떻게 쓰세요?\r\n다음 편은 레티놀!  ");
    expect((await getEpisode(episode.id))?.pinnedComment).toBe("여러분은 어떻게 쓰세요?\n다음 편은 레티놀!");

    await expect(setPinnedComment(episode.id, "가".repeat(PINNED_COMMENT_MAX + 1))).rejects.toThrow(RangeError);
    await setPinnedComment(episode.id, "😀".repeat(PINNED_COMMENT_MAX));
    expect([...((await getEpisode(episode.id))?.pinnedComment ?? "")].length).toBe(PINNED_COMMENT_MAX);

    await setPinnedComment(episode.id, "   ");
    expect((await getEpisode(episode.id))?.pinnedComment).toBe("");
    await expect(setPinnedComment(episode.id + 1000, "x")).rejects.toThrow(EpisodeNotFoundError);
  });
});
