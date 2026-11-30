import { describe, expect, it } from "vitest";
import { checkMusicUpload, defaultMusicUpload, musicUploadFields, musicUploadText, parseTags } from "@/pipeline/music/upload";

describe("하박 업로드 문구", () => {
  const episode = { topic: "떡볶이는 못 참지", outline: "밤의 분식집 랩." };

  it("기본값: Claude 가 지은 제목, 컨셉 + 채널 끝문구, #shorts, 합성 표시 켬", () => {
    expect(defaultMusicUpload(episode, "— 하박")).toEqual({
      title: "떡볶이는 못 참지",
      description: "밤의 분식집 랩.\n\n— 하박",
      tags: "#shorts",
      synthetic: true,
    });
    const saved = { title: "t", description: "d", tags: "", synthetic: false };
    expect(musicUploadFields({ uploadText: saved }, episode, "— 하박")).toBe(saved);
    expect(musicUploadFields({ uploadText: null }, episode).description).toBe("밤의 분식집 랩.");
  });

  it("태그는 공백·쉼표로 나누고 # 를 뗀다. 설명 끝에 해시태그 줄", () => {
    expect(parseTags(" #shorts, 하박  ##랩,,")).toEqual(["shorts", "하박", "랩"]);
    expect(musicUploadText({ title: " 분식 <랩> ", description: "설명", tags: "#하박 랩", synthetic: true })).toEqual({
      title: "분식 랩",
      description: "설명\n\n#하박 #랩",
      tags: ["하박", "랩"],
      synthetic: true,
    });
  });

  it("입력 검사: 빈 제목, 너무 긴 값, < > 는 받지 않는다", () => {
    const ok = { title: "t", description: "", tags: "", synthetic: true };
    expect(checkMusicUpload({ ...ok, title: "  제목  " }).title).toBe("제목");
    expect(() => checkMusicUpload({ ...ok, title: " " })).toThrow("제목을");
    expect(() => checkMusicUpload({ ...ok, title: "가".repeat(101) })).toThrow("100자");
    expect(() => checkMusicUpload({ ...ok, description: "<b>" })).toThrow("< >");
    expect(() => checkMusicUpload({ ...ok, description: "가".repeat(1501) })).toThrow("1,500자");
  });
});
