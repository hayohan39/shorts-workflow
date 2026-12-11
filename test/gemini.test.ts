import { describe, expect, it } from "vitest";
import { generateGeminiImage, isGeminiModel, readGeminiKey } from "@/pipeline/providers/gemini";
import { costLabel, estimateScenes, generateToBlob, sceneCost, type RenderStepDeps } from "@/pipeline/steps/render";

const IMAGE = "gemini:gemini-3.1-flash-image";
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

/** 요청을 적어 두고 정해 둔 응답을 돌려주는 가짜 fetch(참고 이미지 주소는 그림 바이트를 돌려준다). */
function fakeFetch(reply: { status?: number; body: unknown }) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (url.startsWith("https://blob.example/")) return new Response(png, { headers: { "content-type": "image/png" } });
    return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200 });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

const imageReply = {
  candidates: [
    {
      finishReason: "STOP",
      content: { parts: [{ inlineData: { mimeType: "image/jpeg", data: Buffer.from("jpg").toString("base64") } }] },
    },
  ],
  usageMetadata: { candidatesTokenCount: 1120 },
};

describe("Gemini 이미지", () => {
  it("모델 구분·키 읽기", () => {
    expect(isGeminiModel(IMAGE)).toBe(true);
    expect(isGeminiModel("fal-ai/bytedance/seedream/v4.5/text-to-image")).toBe(false);
    expect(isGeminiModel(null)).toBe(false);
    expect(readGeminiKey({ GEMINI_API_KEY: " k " })).toBe("k");
    expect(() => readGeminiKey({})).toThrow("GEMINI_API_KEY");
  });

  it("프롬프트·참고 이미지·9:16·2K 로 요청하고 이미지를 돌려준다", async () => {
    const { fetchImpl, calls } = fakeFetch({ body: imageReply });
    const image = await generateGeminiImage(
      { modelId: IMAGE, prompt: "raccoon", references: [{ data: png, mimeType: "image/png" }], aspectRatio: "9:16" },
      { key: "k", fetchImpl },
    );
    expect(image).toMatchObject({ mimeType: "image/jpeg", outputTokens: 1120 });
    expect(image.bytes.toString()).toBe("jpg");
    expect(calls[0].url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-image:generateContent");
    expect((calls[0].init?.headers as Record<string, string>)["x-goog-api-key"]).toBe("k");
    const body = JSON.parse(String(calls[0].init?.body));
    expect(body.generationConfig).toEqual({
      responseModalities: ["IMAGE"],
      imageConfig: { aspectRatio: "9:16", imageSize: "2K" },
    });
    expect(body.contents[0].parts).toEqual([
      { text: "raccoon" },
      { inline_data: { mime_type: "image/png", data: png.toString("base64") } },
    ]);
  });

  it("거절·오류는 이유와 함께 실패한다", async () => {
    const blocked = fakeFetch({ body: { candidates: [{ finishReason: "IMAGE_SAFETY", content: { parts: [] } }] } });
    await expect(
      generateGeminiImage(
        { modelId: IMAGE, prompt: "x", references: [], aspectRatio: "9:16" },
        { key: "k", fetchImpl: blocked.fetchImpl },
      ),
    ).rejects.toThrow("IMAGE_SAFETY");
    const broke = fakeFetch({ status: 402, body: { error: { message: "Your prepayment credits are depleted." } } });
    await expect(
      generateGeminiImage(
        { modelId: IMAGE, prompt: "x", references: [], aspectRatio: "9:16" },
        { key: "k", fetchImpl: broke.fetchImpl },
      ),
    ).rejects.toThrow("HTTP 402): Your prepayment credits are depleted.");
  });

  it("장면 생성은 Gemini 모델이면 ManyMotions 를 거치지 않고 참고 이미지를 내려받아 보내며, 크레딧 0·달러를 남긴다", async () => {
    const { fetchImpl, calls } = fakeFetch({ body: imageReply });
    const uploads: { pathname: string; type: string }[] = [];
    const deps: RenderStepDeps = {
      media: {
        callTool: async () => {
          throw new Error("ManyMotions 를 부르면 안 된다");
        },
      },
      put: async (pathname, _body, type) => {
        uploads.push({ pathname, type });
        return { url: `https://blob.example/${pathname}` };
      },
      fetchImpl,
      geminiKey: "k",
    };
    const made = await generateToBlob(deps, {
      kind: "image",
      modelId: IMAGE,
      params: {
        prompt: "p",
        aspect_ratio: "9:16",
        count: 1,
        image_urls: ["https://blob.example/ref-1.png", "https://blob.example/ref-2.png"],
      },
      pathname: "episodes/1/scene-5.jpg",
    });
    expect(made).toMatchObject({ url: "https://blob.example/episodes/1/scene-5.jpg", credits: 0, jobId: null, costUsd: 0.1 });
    expect(uploads).toEqual([{ pathname: "episodes/1/scene-5.jpg", type: "image/jpeg" }]);
    expect(calls.map((call) => call.url).slice(0, 2)).toEqual([
      "https://blob.example/ref-1.png",
      "https://blob.example/ref-2.png",
    ]);
    await expect(generateToBlob(deps, { kind: "video", modelId: IMAGE, params: {}, pathname: "v.mp4" })).rejects.toThrow(
      "아직 이미지만",
    );
  });

  it("예상 비용: ManyMotions 는 실제 차감 크레딧(영상 525·이미지 30), Gemini 이미지는 달러", () => {
    expect(sceneCost("video", "kling")).toEqual({ credits: 525, usd: 0 });
    expect(sceneCost("image", IMAGE)).toEqual({ credits: 0, usd: 0.1 });
    const scenes = [{ kind: "video" as const }, { kind: "image" as const }, { kind: "image" as const }];
    expect(costLabel(estimateScenes(scenes, { video: "kling", image: IMAGE }))).toBe("약 525크레딧 + $0.20");
    expect(costLabel(estimateScenes(scenes, { video: "kling", image: "seedream" }))).toBe("약 585크레딧");
    expect(costLabel({ credits: 0, usd: 0.1 })).toBe("약 $0.10");
  });
});
