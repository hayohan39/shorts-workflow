import type Anthropic from "@anthropic-ai/sdk";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Asset } from "@/pipeline/assets";
import {
  buildImagePromptsMessage,
  checkImagePrompts,
  fullPrompt,
  PROMPT_SUFFIX,
  writeImagePrompts,
} from "@/pipeline/music/image-prompts";
import { alignLyrics, parseLyrics, type Transcript } from "@/pipeline/music/lyrics";
import { canEditImages, isSceneImagePath, parseMusicUploadPath, sceneImageUploadPath } from "@/pipeline/music/rules";
import { planSections, sceneCount, sceneImages } from "@/pipeline/music/scenes";
import type { SendMessage } from "@/pipeline/script/generate";
import type { MusicImageDeps } from "@/pipeline/steps/music-images";
import { createMigratedSchema, testDatabaseUrl } from "./helpers/db";

const fixtures = path.join(process.cwd(), "test", "fixtures");
const transcript = JSON.parse(readFileSync(path.join(fixtures, "align-transcript.json"), "utf8")) as Transcript;
const lyricsText = readFileSync(path.join(fixtures, "align-lyrics.txt"), "utf8");
// 줄 시작: 3.06 · 7.49 · 13.06 · 16.99 · 22.56 · 26.99
const lines = alignLyrics(parseLyrics(lyricsText), transcript);

type Message = Anthropic.Beta.Messages.BetaMessage;
const reply = (input: unknown, id = "tu_1") =>
  ({
    id: "m",
    type: "message",
    role: "assistant",
    model: "claude-haiku-5-5",
    stop_reason: "tool_use",
    content: [{ type: "tool_use", id, name: "submit_images", input }],
    usage: { input_tokens: 800, output_tokens: 300 },
  }) as unknown as Message;

function fakeSend(responses: Message[]) {
  const calls: Parameters<SendMessage>[0][] = [];
  const send: SendMessage = async (params) => {
    calls.push(structuredClone(params));
    const next = responses.shift();
    if (!next) throw new Error("예상하지 못한 호출");
    return next;
  };
  return { send, calls };
}

describe("하박 장면 나누기", () => {
  it("음원 15초마다 1장(올림), 최소 2장, 최대 12장", () => {
    expect([10, 15, 16, 30, 31, 45, 60, 61, 120, 180].map(sceneCount)).toEqual([2, 2, 2, 2, 3, 3, 4, 5, 8, 12]);
  });

  it("고르게 나눈 시각에 가장 가까운 가사 줄 시작에서 나누고, 장면마다 부르는 가사를 붙인다", () => {
    expect(planSections(lines, { start: 10, end: 30 })).toEqual([
      { no: 1, start: 10, end: 22.56, lyrics: [lines[2].text, lines[3].text] },
      { no: 2, start: 22.56, end: 30, lyrics: [lines[4].text, lines[5].text] },
    ]);
    const three = planSections(lines, { start: 0, end: 30 }, 3);
    expect(three.map((s) => [s.start, s.end])).toEqual([
      [0, 7.49],
      [7.49, 22.56],
      [22.56, 30],
    ]);
  });

  it("맞는 줄이 없거나 너무 짧아지면 고르게 나눈 시각 그대로(장면은 4초 이상)", () => {
    expect(planSections([], { start: 0, end: 20 }).map((s) => [s.start, s.end])).toEqual([
      [0, 10],
      [10, 20],
    ]);
    // 줄 시작이 구간 끝 2초 전뿐이면 쓰지 않는다
    expect(planSections([{ text: "a", start: 18, end: 19 }], { start: 0, end: 20 })[0].end).toBe(10);
  });

  it("지금 구성의 이미지만, 다시 만들기로 밀어낸 것은 빼고 최근 것", () => {
    const asset = (id: number, sceneNo: number, meta: Record<string, unknown>) =>
      ({ id, sceneNo, kind: "image", url: `https://b/${id}.jpg`, meta }) as unknown as Asset;
    const assets = [
      asset(5, 1, { planVersion: 2 }),
      asset(4, 1, { planVersion: 2, replaced: true }),
      asset(3, 2, { planVersion: 1 }),
      asset(2, 2, { planVersion: 2, replaced: true }),
    ];
    const done = sceneImages(assets, 2);
    expect([...done.keys()]).toEqual([1]);
    expect(done.get(1)?.id).toBe(5);
  });

  it("장면 이미지 업로드 경로는 음원과 같은 폴더, 파일 이름으로 가른다", () => {
    expect(sceneImageUploadPath(7, 2, "내 사진.PNG")).toBe("music/7/scene-2-track.png");
    expect(sceneImageUploadPath(7, 2, "cover art.jpg")).toBe("music/7/scene-2-cover-art.jpg");
    // 한글 이름도 이미지 경로로 읽히고, 업로드 토큰 경로 검사도 통과한다
    expect(isSceneImagePath(sceneImageUploadPath(7, 2, "내 사진.PNG"))).toBe(true);
    expect(parseMusicUploadPath(sceneImageUploadPath(7, 2, "a".repeat(80) + ".jpeg"))).toBe(7);
    expect(isSceneImagePath("music/7/scene-2-cover-art.jpg")).toBe(true);
    expect(isSceneImagePath("music/7/song.mp3")).toBe(false);
  });

  it("이미지는 가사 확정 뒤(이미지 단계)에만 고친다", () => {
    const base = { route: "music" as const, step: null, stepState: null };
    expect(canEditImages({ ...base, status: "approved" })).toBe(true);
    expect(canEditImages({ ...base, status: "rendering" })).toBe(true);
    expect(canEditImages({ ...base, status: "queued" })).toBe(false);
    expect(canEditImages({ ...base, status: "failed", step: "render", stepState: "failed" })).toBe(true);
    expect(canEditImages({ ...base, status: "rendering", step: "render", stepState: "running" })).toBe(false);
  });
});

describe("하박 이미지 프롬프트", () => {
  it("채널 캐릭터가 있으면 장면마다 캐릭터 여부를 받고, 없으면 모두 false", async () => {
    const scenes = planSections(lines, { start: 10, end: 30 });
    const base = { title: "떡볶이 랩", concept: "", scenes };
    const withChar = fakeSend([reply({ style: "s", prompts: ["a", "b"], characters: [true, false] })]);
    const result = await writeImagePrompts(
      { ...base, character: { name: "하박이", description: "" } },
      { model: "m", send: withChar.send },
    );
    expect(result.characters).toEqual([true, false]);
    expect(buildImagePromptsMessage({ ...base, character: { name: "하박이", description: "곰" } })).toContain(
      "Channel character: 하박이",
    );
    // 캐릭터가 없으면 Claude 가 true 를 보내도 쓰지 않는다
    const none = fakeSend([reply({ style: "s", prompts: ["a", "b"], characters: [true, true] })]);
    expect((await writeImagePrompts(base, { model: "m", send: none.send })).characters).toEqual([false, false]);
    expect(buildImagePromptsMessage(base)).toContain("Channel character: none");
    // 표현 지침을 프롬프트 쓰는 Claude 에게도 보낸다(공통 스타일이 지침과 어긋나지 않게)
    const withNotes = buildImagePromptsMessage({ ...base, character: { name: "하박", description: "", imageNotes: " 귀엽고 밝게 " } });
    expect(withNotes).toContain("Character drawing rules (in Korean, must follow):\n귀엽고 밝게");
    expect(buildImagePromptsMessage({ ...base, character: { name: "하박", description: "" } })).not.toContain("drawing rules");
  });

  it("구성을 다시 짜면 바로 앞 구성의 프롬프트를 함께 보내 다른 그림을 찾게 한다", async () => {
    const { previousPrompts } = await import("@/pipeline/steps/music-images");
    const asset = (sceneNo: number, planVersion: number, prompt?: string) => ({ sceneNo, meta: { planVersion, prompt } });
    const assets = [asset(2, 2, `gym desk. ${PROMPT_SUFFIX}`), asset(1, 2, "gym chair"), asset(1, 2, "gym chair"), asset(3, 2), asset(1, 1, "old")];
    expect(previousPrompts(assets)).toEqual(["gym chair", "gym desk."]);
    expect(previousPrompts([])).toEqual([]);
    const base = { title: "헬스장", concept: "", scenes: planSections(lines, { start: 10, end: 30 }) };
    expect(buildImagePromptsMessage({ ...base, previousPrompts: ["gym chair"] })).toContain(
      "Prompts from the earlier version being replaced:\n- gym chair",
    );
    expect(buildImagePromptsMessage({ ...base, previousPrompts: [] })).not.toContain("earlier version");
  });

  const request = {
    title: "떡볶이 랩",
    concept: "분식집 광고 랩",
    scenes: planSections(lines, { start: 10, end: 30 }),
  };

  it("사용자 메시지에 제목·컨셉·장면별 가사를 넣는다", () => {
    const message = buildImagePromptsMessage(request);
    expect(message).toContain("Song title: 떡볶이 랩");
    expect(message).toContain("Concept: 분식집 광고 랩");
    expect(message).toContain(`1. 10.0s-22.6s lyrics: ${lines[2].text} / ${lines[3].text}`);
    expect(buildImagePromptsMessage({ ...request, concept: " " })).toContain("Concept: (none");
    // 채널 지침·이번 곡 제작 방향(한국어)이 있으면 함께 보낸다
    const guided = buildImagePromptsMessage({ ...request, guide: "늘 같은 너구리 캐릭터", direction: "수채화" });
    expect(guided).toContain("Channel guide:\n늘 같은 너구리 캐릭터");
    expect(guided).toContain("Direction for this song:\n수채화");
    expect(message).not.toContain("Channel guide");
  });

  it("장면 수·빈 값 검사, 최종 프롬프트는 장면 + 스타일 + 세로·글자 없음", () => {
    expect(checkImagePrompts({ style: "x", prompts: ["a"] }, 2)).toEqual(["Submit exactly 2 prompts (got 1)."]);
    expect(checkImagePrompts({ style: " ", prompts: ["a", " "] }, 2)).toEqual(["style is empty.", "A prompt is empty."]);
    expect(fullPrompt("A cozy snack bar at night.", "warm anime style. ")).toBe(
      `A cozy snack bar at night. warm anime style. ${PROMPT_SUFFIX}`,
    );
  });

  it("형식이 틀리면 한 번 고치게 하고, 비용을 더한다", async () => {
    const { send, calls } = fakeSend([
      reply({ style: "anime", prompts: ["only one"] }, "a"),
      reply({ style: "warm anime", prompts: [" snack bar ", "friends eating"] }, "b"),
    ]);
    const result = await writeImagePrompts(request, { model: "claude-haiku-5-5", send });
    expect(result).toMatchObject({ style: "warm anime", prompts: ["snack bar", "friends eating"] });
    expect(result.costUsd).toBeGreaterThan(0);
    expect(calls).toHaveLength(2);
    expect(calls[0].tools?.[0]).toMatchObject({ name: "submit_images", strict: true });
    expect(JSON.stringify(calls[1].messages.at(-1))).toContain("Submit exactly 2 prompts");
  });
});

describe.skipIf(!testDatabaseUrl)("하박 이미지 (실제 DB, 가짜 Claude·Gemini·Blob)", () => {
  let drop: () => Promise<void>;
  const BLOB = "https://x.public.blob.vercel-storage.com";

  beforeAll(async () => {
    const schema = await createMigratedSchema("musicimg");
    drop = schema.drop;
    process.env.DATABASE_URL = schema.url;
  });

  afterAll(async () => {
    const { getPool } = await import("@/lib/db");
    await getPool().end();
    await drop();
  });

  /** 음원·가사 시각까지 있는 하박 쇼츠(33초 음원 전체). */
  async function alignedEpisode() {
    const { createEpisode, getEpisode } = await import("@/pipeline/episodes");
    const { saveMusicTrack, saveLyrics, saveLyricLines } = await import("@/pipeline/music/track");
    const episode = await createEpisode({
      topic: "떡볶이 랩",
      outline: "분식집 광고 랩",
      route: "music",
      channel: "music",
      targetSeconds: 20,
    });
    await saveMusicTrack(episode.id, {
      audioUrl: `${BLOB}/music/${episode.id}/song.mp3`,
      fileName: "song.mp3",
      durationSeconds: 33,
    });
    await saveLyrics(episode.id, lyricsText);
    await saveLyricLines(episode.id, lines);
    return (await getEpisode(episode.id))!;
  }

  function fakeImageDeps(prompts: string[][]) {
    const submits: { model: string; prompt: string }[] = [];
    const responses = prompts.map((p) => reply({ style: "warm anime", prompts: p }));
    const { send } = fakeSend(responses);
    const data = Buffer.from("jpg").toString("base64");
    const deps: MusicImageDeps = {
      send,
      put: async (pathname) => ({ url: `${BLOB}/${pathname}` }),
      fetchImpl: (async (url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body));
        submits.push({ model: url.match(/models\/([^:]+):/)![1], prompt: body.contents[0].parts[0].text });
        return Response.json({
          candidates: [{ finishReason: "STOP", content: { parts: [{ inlineData: { mimeType: "image/jpeg", data } }] } }],
        });
      }) as unknown as typeof fetch,
      geminiKey: "k",
    };
    return { deps, submits };
  }

  it("가사 확정 → 이미지 만들기: 장면 나누기·프롬프트(Claude)·장면별 이미지, 다시 돌리면 없는 장면만", async () => {
    const { confirmLyrics, getMusicTrack, updateImagePlanText } = await import("@/pipeline/music/track");
    const { getEpisode } = await import("@/pipeline/episodes");
    const { runMusicImagesStep } = await import("@/pipeline/steps/music-images");
    const { listAssets } = await import("@/pipeline/assets");
    const episode = await alignedEpisode();
    await confirmLyrics(episode.id);
    const approved = (await getEpisode(episode.id))!;
    expect(approved.status).toBe("approved");

    // 33초 음원 전체 → 3장면
    const { deps, submits } = fakeImageDeps([["snack bar at night", "friends sharing tteokbokki", "empty plates at dawn"]]);
    const made = await runMusicImagesStep(approved, { deps });
    expect(made.created).toBe(3);
    expect(made.costUsd).toBeCloseTo(0.1512, 5);
    expect(submits.map((s) => s.model)).toEqual(["gemini-nano-banana-3", "gemini-nano-banana-3", "gemini-nano-banana-3"]);
    expect(submits[0].prompt).toBe(`snack bar at night. warm anime. ${PROMPT_SUFFIX}`);
    const plan = (await getMusicTrack(episode.id))!.imagePlan!;
    expect(plan).toMatchObject({ version: 1, style: "warm anime" });
    expect(plan.scenes.map((s) => [s.no, s.start, s.end])).toEqual(
      planSections(lines, { start: 0, end: 33 }).map((section) => [section.no, section.start, section.end]),
    );
    expect(plan.scenes[0].start).toBe(0);
    expect(plan.scenes.at(-1)!.end).toBe(33);
    const images = sceneImages(await listAssets(episode.id, "image"), 1);
    expect(images.get(1)?.url).toBe(`${BLOB}/music/${episode.id}/scene-1.jpg`);

    // 2번 프롬프트를 고치고 다시 만들기 → 2번만 새로 만든다(Claude 는 다시 부르지 않음)
    await updateImagePlanText(episode.id, { style: "warm anime", prompts: { 2: "two friends laughing" }, regenerate: [2] });
    const again = fakeImageDeps([]);
    expect(await runMusicImagesStep(approved, { deps: again.deps })).toMatchObject({ created: 1 });
    expect(again.submits[0].prompt).toContain("two friends laughing");
    expect(await runMusicImagesStep(approved, { deps: fakeImageDeps([]).deps })).toEqual({ created: 0, costUsd: 0 });
  });

  it("직접 올린 이미지는 그 장면의 이미지가 되고, 구간·가사를 바꾸면 구성을 새로 짠다(번호는 올라간다)", async () => {
    const { confirmLyrics, reopenMusic, saveUploadedSceneImage, saveMusicTrack, saveLyricLines, getMusicTrack, clearImagePlan } =
      await import("@/pipeline/music/track");
    const { getEpisode } = await import("@/pipeline/episodes");
    const { runMusicImagesStep } = await import("@/pipeline/steps/music-images");
    const { listAssets } = await import("@/pipeline/assets");
    const episode = await alignedEpisode();
    await confirmLyrics(episode.id);
    await runMusicImagesStep((await getEpisode(episode.id))!, { deps: fakeImageDeps([["a", "b", "c"]]).deps });

    await expect(saveUploadedSceneImage(episode.id, 1, "https://evil.example/x.jpg")).rejects.toThrow("주소");
    await saveUploadedSceneImage(episode.id, 1, `${BLOB}/music/${episode.id}/scene-1-mine-abc.jpg`);
    const mine = sceneImages(await listAssets(episode.id, "image"), 1).get(1)!;
    expect(mine).toMatchObject({ credits: 0, meta: { uploaded: true } });

    // 이미지 단계에서는 음원을 못 바꾼다 → 다시 고치기로 풀고 음원을 바꾸면 구성이 비워진다
    const song = { audioUrl: `${BLOB}/music/${episode.id}/song2.mp3`, fileName: "song2.mp3", durationSeconds: 33 };
    await expect(saveMusicTrack(episode.id, song)).rejects.toThrow("지금은 음원을 바꿀 수 없습니다");
    await reopenMusic(episode.id);
    await saveMusicTrack(episode.id, song);
    expect((await getMusicTrack(episode.id))!.imagePlan).toBeNull();
    await saveLyricLines(episode.id, lines);
    await confirmLyrics(episode.id);
    const second = fakeImageDeps([["c", "d", "e"]]);
    const sent = vi.fn(second.deps.send);
    await runMusicImagesStep((await getEpisode(episode.id))!, { deps: { ...second.deps, send: sent } });
    expect(JSON.stringify(sent.mock.calls[0][0].messages[0])).toContain("earlier version being replaced");
    expect((await getMusicTrack(episode.id))!.imagePlan!.version).toBe(2);

    await clearImagePlan(episode.id);
    expect((await getMusicTrack(episode.id))!.imagePlan).toBeNull();
  });

  it("가사 시각이 없으면 확정·이미지 만들기를 하지 않는다", async () => {
    const { createEpisode } = await import("@/pipeline/episodes");
    const { saveMusicTrack, confirmLyrics } = await import("@/pipeline/music/track");
    const { triggerStep } = await import("@/pipeline/trigger");
    const { query } = await import("@/lib/db");
    const episode = await createEpisode({ topic: "랩", outline: "", route: "music", channel: "music" });
    await saveMusicTrack(episode.id, {
      audioUrl: `${BLOB}/music/${episode.id}/song.mp3`,
      fileName: "song.mp3",
      durationSeconds: 33,
    });
    await expect(confirmLyrics(episode.id)).rejects.toThrow("가사 줄 시각이 없습니다");
    await query("update episodes set status = 'approved' where id = $1", [episode.id]);
    const dispatch = vi.fn(async () => {});
    await expect(triggerStep(episode.id, "render", dispatch)).rejects.toThrow("가사를 먼저 맞추고 확정");
    expect(dispatch).not.toHaveBeenCalled();
  });
});
