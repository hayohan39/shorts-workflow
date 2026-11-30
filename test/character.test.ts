import { describe, expect, it } from "vitest";
import { parseModelCatalog } from "@/pipeline/catalog";
import { activeCharacter, characterUploadPath, isCharacterBlobUrl, parseCharacterUploadPath } from "@/pipeline/character";
import { recommendedModels } from "@/pipeline/recommended";
import { characterLines } from "@/pipeline/script/prompt";
import { toDraft } from "@/pipeline/script/schema";
import { withCharacterModel } from "@/pipeline/steps/render";
import { validSubmission } from "./helpers/script";

const BLOB = "https://abc123.public.blob.vercel-storage.com";
const on = { imageUrl: `${BLOB}/channels/raccoon/character-x.png`, name: "라쿤씨", description: "안경 쓴 너구리", enabled: true };

describe("채널 대표 캐릭터", () => {
  it("켜져 있고 참고 이미지가 있을 때만 장면 생성에 쓴다(아니면 기존대로)", () => {
    expect(activeCharacter(on)).toMatchObject({ name: "라쿤씨", imageUrl: on.imageUrl });
    expect(activeCharacter({ ...on, enabled: false })).toBeNull();
    expect(activeCharacter({ ...on, imageUrl: null })).toBeNull();
    expect(activeCharacter(null)).toBeNull();
    // 참고 이미지 모델이 없으면(목록에 편집 모델이 없음) 기존대로
    expect(withCharacterModel(activeCharacter(on), null)).toBeNull();
    expect(withCharacterModel(activeCharacter(on), "seedream/4.5/edit")).toMatchObject({ modelId: "seedream/4.5/edit" });
  });

  it("업로드 경로는 채널 폴더, 주소는 우리 Blob 의 그 채널 폴더만", () => {
    expect(characterUploadPath("raccoon", "내 캐릭터.PNG")).toBe("channels/raccoon/character-image.png");
    expect(characterUploadPath("raccoon", "raccoon face.jpg")).toBe("channels/raccoon/character-raccoon-face.jpg");
    expect(parseCharacterUploadPath("channels/raccoon/character-raccoon-face.jpg")).toBe("raccoon");
    expect(parseCharacterUploadPath("channels/raccoon/../x.jpg")).toBeNull();
    expect(parseCharacterUploadPath("music/3/character-a.jpg")).toBeNull();
    expect(isCharacterBlobUrl(on.imageUrl, "raccoon")).toBe(true);
    expect(isCharacterBlobUrl(on.imageUrl, "saesae")).toBe(false);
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
    expect(recommendedModels(catalog).imageRef).toBe("seedream/4.5/edit");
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
