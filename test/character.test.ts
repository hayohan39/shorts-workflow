import { describe, expect, it } from "vitest";
import {
  activeCharacter,
  characterMeta,
  characterPrompt,
  REFERENCE_RULE,
  characterUploadPath,
  isCharacterBlobUrl,
  parseCharacterUploadPath,
} from "@/pipeline/character";
import { characterLines } from "@/pipeline/script/prompt";
import { toDraft } from "@/pipeline/script/schema";
import { characterRefs } from "@/pipeline/steps/render";
import { validSubmission } from "./helpers/script";

const BLOB = "https://abc123.public.blob.vercel-storage.com";
const front = `${BLOB}/channels/raccoon/character-front.png`;
const side = `${BLOB}/channels/raccoon/character-side.png`;
const on = { imageUrls: [front, side], name: "라쿤씨", description: "안경 쓴 너구리", imageNotes: "", enabled: true };

describe("채널 대표 캐릭터", () => {
  it("켜져 있고 참고 이미지가 있을 때만 장면 생성에 쓴다(아니면 기존대로)", () => {
    expect(activeCharacter(on)).toMatchObject({ name: "라쿤씨", imageUrls: [front, side] });
    expect(activeCharacter({ ...on, enabled: false })).toBeNull();
    expect(activeCharacter({ ...on, imageUrls: [] })).toBeNull();
    expect(activeCharacter(null)).toBeNull();
    // Gemini 이미지 모델이 참고 이미지를 최대 3장 받는다(첫 장이 대표)
    const many = { ...on, imageUrls: [front, side, front + "?3", side + "?4"] };
    expect(characterRefs(activeCharacter(many))?.imageUrls).toEqual([front, side, front + "?3"]);
    expect(characterRefs(activeCharacter(on))?.imageUrls).toEqual([front, side]);
    expect(characterRefs(null)).toBeNull();
  });

  it("캐릭터 장면 이미지 프롬프트: 생김새만 참고 이미지를 따르게 하고, 표현 지침이 있으면 끝에 붙인다", () => {
    expect(characterPrompt("raccoon waving", { imageNotes: " 발톱은 그리지 않는다. " })).toBe(
      `raccoon waving\n\n${REFERENCE_RULE}\n\nCharacter drawing rules (must follow): 발톱은 그리지 않는다.`,
    );
    expect(characterPrompt("raccoon waving", { imageNotes: "  " })).toBe(`raccoon waving\n\n${REFERENCE_RULE}`);
    // 옷·자세·표정·배경은 참고 이미지를 베끼지 않고 장면을 따른다. 특정 그림체(납작한 색 등)를 못 박지 않는다
    expect(REFERENCE_RULE).toContain("including outfit, pose, expression and background, comes from the scene above");
    expect(REFERENCE_RULE).not.toMatch(/flat|line work/);
    // 기록에는 그때 보낸 표현 지침을 남긴다(적용됐는지 나중에 확인)
    expect(characterMeta({ imageNotes: " 귀엽게 " })).toEqual({ character: true, characterNotes: "귀엽게" });
    expect(characterMeta({ imageNotes: "" })).toEqual({ character: true });
  });

  it("업로드 경로는 채널 폴더, 주소는 우리 Blob 의 그 채널 폴더만", () => {
    expect(characterUploadPath("raccoon", "내 캐릭터.PNG")).toBe("channels/raccoon/character-image.png");
    expect(characterUploadPath("raccoon", "raccoon face.jpg")).toBe("channels/raccoon/character-raccoon-face.jpg");
    expect(parseCharacterUploadPath("channels/raccoon/character-raccoon-face.jpg")).toBe("raccoon");
    expect(parseCharacterUploadPath("channels/raccoon/../x.jpg")).toBeNull();
    expect(parseCharacterUploadPath("music/3/character-a.jpg")).toBeNull();
    expect(isCharacterBlobUrl(front, "raccoon")).toBe(true);
    expect(isCharacterBlobUrl(front, "saesae")).toBe(false);
    expect(isCharacterBlobUrl("https://evil.example/channels/raccoon/character-x.png", "raccoon")).toBe(false);
  });

  it("대본: 캐릭터 장면 표시는 이미지 장면만 남고, 프롬프트에 캐릭터 안내가 들어간다", () => {
    const submission = validSubmission();
    submission.scenes[0].character = true; // 영상 장면 → 무시
    submission.scenes[1].character = true; // 이미지 장면
    const draft = toDraft(submission);
    expect(draft.scenes.map((scene) => scene.character)).toEqual([false, true, false, false]);
    expect(characterLines({ name: "라쿤씨", description: "안경 쓴 너구리" }).join("\n")).toContain(
      "채널 대표 캐릭터: 라쿤씨 — 안경 쓴 너구리",
    );
    expect(characterLines(null).join("")).toContain("모든 장면의 character 는 false");
    // 표현 지침도 대본을 쓰는 Claude 에게 알려, 장면 프롬프트가 지침과 어긋나지 않게 한다
    expect(characterLines({ name: "라쿤씨", description: "", imageNotes: "귀엽게 그린다." }).join("\n")).toContain(
      "캐릭터 표현 지침(이미지에 그대로 붙는다. character 가 true 인 장면 prompt 는 이와 어긋나는 묘사·분위기를 쓰지 않는다): 귀엽게 그린다.",
    );
    expect(characterLines({ name: "라쿤씨", description: "" }).join("\n")).not.toContain("표현 지침");
  });
});
