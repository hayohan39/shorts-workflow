import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RenderStepDeps } from "@/pipeline/steps/render";
import { createMigratedSchema, testDatabaseUrl } from "./helpers/db";
import { imageSubmission, validSubmission } from "./helpers/script";

type Outcome = "ok" | "fail";
interface Submit {
  type: "video" | "image";
  model: string;
  prompt: string;
  references: number;
  /** 영상 요청 길이(예: "7s") */
  duration?: string;
}

describe.skipIf(!testDatabaseUrl)("장면 생성 (실제 DB, 가짜 Gemini·Blob)", () => {
  let drop: () => Promise<void>;

  beforeAll(async () => {
    const schema = await createMigratedSchema("render");
    drop = schema.drop;
    process.env.DATABASE_URL = schema.url;
  });

  afterAll(async () => {
    const { getPool } = await import("@/lib/db");
    await getPool().end();
    await drop();
  });

  async function approvedEpisode(topic: string, submission = validSubmission()) {
    const { query } = await import("@/lib/db");
    const { createEpisode, getEpisode } = await import("@/pipeline/episodes");
    const { saveScript } = await import("@/pipeline/scripts");
    const { toDraft } = await import("@/pipeline/script/schema");
    const episode = await createEpisode({ topic, outline: "" });
    await saveScript(episode.id, toDraft(submission), { source: "generated", warnings: [], model: null, usage: null });
    await query("update episodes set status = 'approved' where id = $1", [episode.id]);
    return (await getEpisode(episode.id))!;
  }

  /** prompt 로 장면을 구분하는 가짜 Gemini(이미지 generateContent · 영상 interactions). behave(prompt) 가 결과를 정한다. */
  function fakeDeps(behave: (prompt: string) => Outcome) {
    const submits: Submit[] = [];
    const uploads: string[] = [];
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      if (url.includes(".public.blob.vercel-storage.com/"))
        return new Response(new Uint8Array([1]), { headers: { "content-type": "image/png" } });
      if (url === "https://generativelanguage.googleapis.com/v1beta/files/1:download") return new Response(new Uint8Array([2]));
      const body = JSON.parse(String(init?.body ?? "{}"));
      const image = url.match(/\/models\/([^:]+):generateContent$/);
      if (image) {
        const parts = body.contents[0].parts as { text?: string }[];
        const prompt = parts[0].text ?? "";
        submits.push({ type: "image", model: image[1], prompt, references: parts.length - 1 });
        if (behave(prompt) === "fail") return json({ error: { message: "provider error" } }, 500);
        const data = Buffer.from("jpg").toString("base64");
        return json({
          candidates: [{ finishReason: "STOP", content: { parts: [{ inlineData: { mimeType: "image/jpeg", data } }] } }],
        });
      }
      if (url.endsWith("/interactions")) {
        submits.push({
          type: "video",
          model: body.model,
          prompt: body.input,
          references: 0,
          duration: body.response_format.duration,
        });
        if (behave(body.input) === "fail") return json({ id: "i", status: "failed" });
        return json({
          id: "i",
          status: "completed",
          steps: [
            {
              type: "model_output",
              content: [{ type: "video", uri: "https://generativelanguage.googleapis.com/v1beta/files/1:download", mime_type: "video/mp4" }],
            },
          ],
        });
      }
      throw new Error(`예상하지 못한 요청 ${url}`);
    }) as unknown as typeof fetch;
    const deps: RenderStepDeps = {
      put: async (pathname) => {
        uploads.push(pathname);
        return { url: `https://blob.example/${pathname}` };
      },
      fetchImpl,
      geminiKey: "k",
    };
    return { deps, submits, uploads };
  }

  it("4장면을 기본 Gemini 모델로 만들고, 예상 달러를 장면마다 남긴다(설정이 예전 ManyMotions 모델이어도)", async () => {
    const { query } = await import("@/lib/db");
    const { runRenderStep } = await import("@/pipeline/steps/render");
    const { listAssets } = await import("@/pipeline/assets");
    const { monthlyGenerationUsd } = await import("@/pipeline/generation-cost");
    await query("update settings set video_model = 'kling/v3/standard/t2v', image_model = 'seedream/4.5/t2i'");
    const episode = await approvedEpisode("장면");
    const { deps, submits, uploads } = fakeDeps(() => "ok");

    const notes: string[] = [];
    const result = await runRenderStep(episode, { deps, progress: async (n) => void notes.push(n) });
    expect(result.created).toBe(4);
    expect(submits).toHaveLength(4);
    expect(submits.filter((s) => s.type === "video").every((s) => s.model === "gemini-omni-1.2-flash")).toBe(true);
    expect(submits.filter((s) => s.type === "image").every((s) => s.model === "gemini-nano-banana-3")).toBe(true);
    expect(uploads.sort()).toEqual(
      [1, 2, 3, 4].map((no) => expect.stringMatching(new RegExp(`^episodes/${episode.id}/scene-${no}\\.`))),
    );

    const assets = await listAssets(episode.id);
    expect(assets.map((a) => a.sceneNo).sort()).toEqual([1, 2, 3, 4]);
    expect(assets.every((a) => a.credits === 0 && typeof a.meta.costUsd === "number")).toBe(true);
    const total = assets.reduce((sum, a) => sum + (a.meta.costUsd as number), 0);
    expect(result.costUsd).toBeCloseTo(total);
    expect(notes.at(-1)).toBe(`장면 4/4 완료 · 약 $${total.toFixed(2)}`);
    expect((await monthlyGenerationUsd()).usd).toBeCloseTo(total);
    await query("update settings set video_model = null, image_model = null");

    // 다시 돌려도 이미 만든 장면은 만들지 않는다.
    const again = fakeDeps(() => "ok");
    expect(await runRenderStep(episode, { deps: again.deps })).toEqual({ created: 0, costUsd: 0 });
    expect(again.submits).toHaveLength(0);
  });

  it("영상은 내레이션 실제 길이에 맞춰 장면마다 길이를 정해 요청한다(내레이션이 없으면 글자 수로 어림)", async () => {
    const { runRenderStep, videoSceneSeconds } = await import("@/pipeline/steps/render");
    const { saveAsset } = await import("@/pipeline/assets");
    const episode = await approvedEpisode("영상 길이");
    await saveAsset({
      episodeId: episode.id,
      kind: "voice",
      model: "chirp3-hd",
      credits: 0,
      url: "https://blob.example/n.mp3",
      meta: {},
    });
    const { deps, submits } = fakeDeps(() => "ok");
    const read: string[] = [];
    deps.narrationSeconds = async (url) => {
      read.push(url);
      return 40;
    };
    await runRenderStep(episode, { deps });
    expect(read).toEqual(["https://blob.example/n.mp3"]);
    const expected = videoSceneSeconds(validSubmission().scenes, 40);
    const videos = validSubmission().scenes.filter((scene) => scene.kind === "video");
    expect(
      submits
        .filter((s) => s.type === "video")
        .map((s) => s.duration)
        .sort(),
    ).toEqual(videos.map((scene) => `${expected.get(scene.no)}s`).sort());
  });

  it("장면 하나 다시 만들기: 그 장면만 고친 프롬프트로, 예전 생성물은 비용 합계에 남고, 합성 뒤에도 장면 생성을 허용한다", async () => {
    const { query } = await import("@/lib/db");
    const { getEpisode } = await import("@/pipeline/episodes");
    const { runRenderStep, scenesDone, hasMissingScenes } = await import("@/pipeline/steps/render");
    const { canRedoScenes, prepareSceneRedo } = await import("@/pipeline/scene-redo");
    const { listAssets } = await import("@/pipeline/assets");
    const { monthlyGenerationUsd } = await import("@/pipeline/generation-cost");
    const { triggerStep } = await import("@/pipeline/trigger");
    const episode = await approvedEpisode("다시 만들기");
    await expect(prepareSceneRedo(episode.id, 1, "new")).rejects.toThrow("장면을 만든 뒤"); // 승인 상태(장면 생성 전)
    await runRenderStep(episode, { deps: fakeDeps(() => "ok").deps });
    await query("update episodes set status = 'video_review', step = 'compose', step_state = 'done' where id = $1", [episode.id]);
    const before = (await monthlyGenerationUsd()).usd;
    // 합성한 뒤에는 빠진 장면이 없으면 장면 생성을 막는다
    expect(await hasMissingScenes(episode.id)).toBe(false);
    await expect(triggerStep(episode.id, "render", async () => {})).rejects.toThrow("다시 만들기를 쓰세요");

    expect(canRedoScenes((await getEpisode(episode.id))!)).toBe(true);
    await expect(prepareSceneRedo(episode.id, 9, "new")).rejects.toThrow("장면을 찾을 수 없습니다");
    await expect(prepareSceneRedo(episode.id, 2, "  ")).rejects.toThrow("프롬프트를 입력하세요");
    await prepareSceneRedo(episode.id, 2, " a corgi sliding on ice ");
    expect([...scenesDone(await listAssets(episode.id), 1).keys()].sort()).toEqual([1, 3, 4]);
    expect(await hasMissingScenes(episode.id)).toBe(true);
    const dispatched: string[] = [];
    await triggerStep(episode.id, "render", async (step) => void dispatched.push(step));
    expect(dispatched).toEqual(["render"]);

    const again = fakeDeps(() => "ok");
    const result = await runRenderStep((await getEpisode(episode.id))!, { deps: again.deps });
    expect(again.submits.map((s) => s.prompt)).toEqual(["a corgi sliding on ice"]);
    expect(result.created).toBe(1);
    const scene2 = scenesDone(await listAssets(episode.id), 1).get(2)!;
    expect(scene2.meta).toMatchObject({ prompt: "a corgi sliding on ice", redo: true });
    // 물린 생성물도 이번 달 비용에 남는다(지우지 않는다)
    expect((await monthlyGenerationUsd()).usd).toBeCloseTo(before + result.costUsd);
  });

  it("채널 캐릭터가 켜져 있으면 캐릭터 장면에만 참고 이미지를 보내고, 꺼져 있으면 글로만", async () => {
    const { query } = await import("@/lib/db");
    const { createEpisode, getEpisode } = await import("@/pipeline/episodes");
    const { saveScript } = await import("@/pipeline/scripts");
    const { toDraft } = await import("@/pipeline/script/schema");
    const { changeCharacterImages, getChannel, updateCharacter } = await import("@/pipeline/channels");
    const { runRenderStep } = await import("@/pipeline/steps/render");
    const { listAssets } = await import("@/pipeline/assets");
    const front = "https://abc123.public.blob.vercel-storage.com/channels/raccoon/character-front.png";
    const side = "https://abc123.public.blob.vercel-storage.com/channels/raccoon/character-side.png";
    await changeCharacterImages("raccoon", "add", side);
    await changeCharacterImages("raccoon", "add", front);
    await changeCharacterImages("raccoon", "primary", front);
    expect((await getChannel("raccoon"))?.character.imageUrls).toEqual([front, side]);
    await updateCharacter("raccoon", { name: "라쿤씨", description: "", imageNotes: "발톱은 그리지 않는다.", enabled: true });

    const make = async (topic: string) => {
      const submission = validSubmission();
      submission.scenes[1].character = true;
      const episode = await createEpisode({ topic, outline: "", channel: "raccoon" });
      await saveScript(episode.id, toDraft(submission), { source: "generated", warnings: [], model: null, usage: null });
      await query("update episodes set status = 'approved' where id = $1", [episode.id]);
      return (await getEpisode(episode.id))!;
    };
    const episode = await make("캐릭터");
    const { deps, submits } = fakeDeps(() => "ok");
    await runRenderStep(episode, { deps });
    const images = submits.filter((s) => s.type === "image");
    const withCharacter = images.find((s) => s.prompt.startsWith(validSubmission().scenes[1].prompt))!;
    expect(withCharacter.references).toBe(2);
    // 표현 지침은 캐릭터 장면 프롬프트에만 붙고, 저장하는 프롬프트(다시 만들기 기본값)는 대본 그대로
    expect(withCharacter.prompt).toContain("Character drawing rules (must follow): 발톱은 그리지 않는다.");
    expect(images.find((s) => s.prompt === validSubmission().scenes[3].prompt)).toBeDefined();
    expect((await listAssets(episode.id)).find((a) => a.sceneNo === 2)?.meta.prompt).toBe(validSubmission().scenes[1].prompt);
    expect(images.find((s) => s.prompt === validSubmission().scenes[3].prompt)?.references).toBe(0);
    expect(withCharacter.prompt).toContain("The reference image shows who the character is");
    expect((await listAssets(episode.id)).find((a) => a.sceneNo === 2)?.meta).toMatchObject({
      character: true,
      characterNotes: "발톱은 그리지 않는다.",
    });

    // 꺼 두면 캐릭터 장면 표시가 있어도 글로만
    await updateCharacter("raccoon", { name: "라쿤씨", description: "", imageNotes: "", enabled: false });
    const off = fakeDeps(() => "ok");
    await runRenderStep(await make("캐릭터 끔"), { deps: off.deps });
    expect(off.submits.filter((s) => s.type === "image").every((s) => s.references === 0)).toBe(true);
    await expect(changeCharacterImages("raccoon", "add", "https://evil.example/x.png")).rejects.toThrow("주소");
    for (const n of [1, 2]) await changeCharacterImages("raccoon", "add", front.replace("front", `more-${n}`));
    await expect(changeCharacterImages("raccoon", "add", front.replace("front", "fifth"))).rejects.toThrow("4장까지");
    // 같은 이미지를 다시 올리면 늘지 않고 맨 뒤로
    await changeCharacterImages("raccoon", "add", front);
    expect((await getChannel("raccoon"))?.character.imageUrls).toHaveLength(4);
    for (const url of (await getChannel("raccoon"))!.character.imageUrls) await changeCharacterImages("raccoon", "remove", url);
    expect((await getChannel("raccoon"))?.character.imageUrls).toEqual([]);
  });

  it("일부가 실패하면 끝난 장면만 저장하고, 다시 시도하면 나머지만 만든다", async () => {
    const { runRenderStep } = await import("@/pipeline/steps/render");
    const { listAssets } = await import("@/pipeline/assets");
    const episode = await approvedEpisode("부분 실패");
    const lastPrompt = validSubmission().scenes[3].prompt;

    const first = fakeDeps((prompt) => (prompt === lastPrompt ? "fail" : "ok"));
    await expect(runRenderStep(episode, { deps: first.deps })).rejects.toThrow(/장면 1개 생성 실패.*\n4번: .*provider error/);
    expect((await listAssets(episode.id)).map((a) => a.sceneNo).sort()).toEqual([1, 2, 3]);

    const retry = fakeDeps(() => "ok");
    expect(await runRenderStep(episode, { deps: retry.deps })).toMatchObject({ created: 1 });
    expect(retry.submits.map((s) => s.prompt)).toEqual([lastPrompt]);
  });

  it("절약형 네 장면은 이미지 요청 네 번만 발생한다", async () => {
    const { runRenderStep } = await import("@/pipeline/steps/render");
    const { query } = await import("@/lib/db");
    await query("update settings set image_model = 'gemini:gemini-3.1-flash-image'");
    const episode = await approvedEpisode("절약형", imageSubmission());
    const { deps, submits } = fakeDeps(() => "ok");
    const result = await runRenderStep(episode, { deps });
    expect(submits.map((s) => s.type)).toEqual(["image", "image", "image", "image"]);
    expect(submits.every((s) => s.model === "gemini-nano-banana-3")).toBe(true);
    expect(result.costUsd).toBeCloseTo(0.2016, 5);
    const events = await query<{ model: string; usd: string }>(
      "select model, usd from usage_events where episode_id = $1 and kind = 'scene_image'", [episode.id],
    );
    expect(events).toHaveLength(4);
    expect(events.every((e) => e.model === "gemini:gemini-nano-banana-3" && Number(e.usd) === 0.0504)).toBe(true);
  });
});
