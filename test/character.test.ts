import { describe, expect, it } from "vitest";
import { parseModelCatalog } from "@/pipeline/catalog";
import {
  activeCharacter,
  characterUploadPath,
  isCharacterBlobUrl,
  parseCharacterUploadPath,
  referenceUrls,
} from "@/pipeline/character";
import { recommendedModels } from "@/pipeline/recommended";
import { characterLines } from "@/pipeline/script/prompt";
import { toDraft } from "@/pipeline/script/schema";
import { withCharacterModel } from "@/pipeline/steps/render";
import { validSubmission } from "./helpers/script";

const BLOB = "https://abc123.public.blob.vercel-storage.com";
const front = `${BLOB}/channels/raccoon/character-front.png`;
const side = `${BLOB}/channels/raccoon/character-side.png`;
const on = { imageUrls: [front, side], name: "라쿤씨", description: "안경 쓴 너구리", enabled: true };

describe("채널 대표 캐릭터", () => {
  it("켜져 있고 참고 이미지가 있을 때만 장면 생성에 쓴다(아니면 기존대로)", () => {
    expect(activeCharacter(on)).toMatchObject({ name: "라쿤씨", imageUrls: [front, side] });
    expect(activeCharacter({ ...on, enabled: false })).toBeNull();
    expect(activeCharacter({ ...on, imageUrls: [] })).toBeNull();
    expect(activeCharacter(null)).toBeNull();
    // 참고 이미지 모델이 없으면(목록에 편집 모델이 없음) 기존대로
    expect(withCharacterModel(activeCharacter(on), { imageRef: null, imageRefMulti: true })).toBeNull();
    // 여러 장 받는 모델이면 전부, 한 장만 받는 모델이면 대표(첫 장)만
    expect(withCharacterModel(activeCharacter(on), { imageRef: "seedream/4.5/edit", imageRefMulti: true })).toMatchObject({
      modelId: "seedream/4.5/edit",
      imageUrls: [front, side],
    });
    expect(withCharacterModel(activeCharacter(on), { imageRef: "flux/kontext", imageRefMulti: false })?.imageUrls).toEqual([
      front,
    ]);
    expect(referenceUrls(["a", "b", "c", "d", "e"], true)).toEqual(["a", "b", "c", "d"]);
    // Gemini 이미지 모델이면 편집 모델 없이 같은 모델이 참고 이미지(최대 3장)를 받는다
    const many = { ...on, imageUrls: [front, side, front + "?3", side + "?4"] };
    expect(
      withCharacterModel(activeCharacter(many), { image: "gemini:gemini-3.1-flash-image", imageRef: null, imageRefMulti: false }),
    ).toMatchObject({ modelId: "gemini:gemini-3.1-flash-image", imageUrls: [front, side, front + "?3"] });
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

  it("참고 이미지 모델: 편집 모델 중 Seedream 4.5 Edit 를 추천한다", () => {
    const catalog = parseModelCatalog({
      list_models: {
        image: [
          { id: "seedream/4.5/t2i", name: "Seedream 4.5", category: "generate", aspect_ratios: ["9:16"] },
          { id: "flux/kontext", name: "Flux Kontext", category: "edit", requires_image: true, aspect_ratios: ["9:16"] },
          {
            id: "seedream/4.5/edit",
            name: "Seedream 4.5 Edit",
            category: "edit",
            multi_ref: true,
            requires_image: true,
            aspect_ratios: ["9:16"],
          },
          { id: "esrgan", name: "ESRGAN", category: "upscale", requires_image: true },
        ],
      },
    });
    expect(catalog.image.map((o) => o.id)).toEqual(["seedream/4.5/t2i"]);
    expect(catalog.imageRef?.map((o) => o.id)).toEqual(["flux/kontext", "seedream/4.5/edit"]);
    expect(recommendedModels(catalog)).toMatchObject({ imageRef: "seedream/4.5/edit", imageRefMulti: true });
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
  });
});
