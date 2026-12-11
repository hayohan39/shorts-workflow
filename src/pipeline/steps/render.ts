import type { Episode } from "@/pipeline/episodes";
import { activeCharacter, referenceUrls } from "@/pipeline/character";
import { getChannel } from "@/pipeline/channels";
import { listAssets, saveAsset, type Asset } from "@/pipeline/assets";
import { monthlyCredits } from "@/pipeline/credits";
import { copyToBlob, createBlobPut, readBlobToken, type BlobPut } from "@/pipeline/providers/blob";
import {
  createManyMotionsClient,
  downloadHeaders,
  readManyMotionsKey,
  resolveManyMotionsUrl,
} from "@/pipeline/providers/manymotions";
import { JobLostError, submitMedia, waitForMedia } from "@/pipeline/providers/media-forge";
import {
  GEMINI_IMAGE_USD,
  GEMINI_REFERENCE_MAX,
  generateGeminiImage,
  generateGeminiVideo,
  geminiVideoUsd,
  isGeminiModel,
  readGeminiKey,
} from "@/pipeline/providers/gemini";
import type { McpClient } from "@/pipeline/providers/mcp";
import type { PollOptions } from "@/pipeline/providers/poll";
import { latestSuccessfulProbe } from "@/pipeline/probe";
import { effectiveModels, type RecommendedModels } from "@/pipeline/recommended";
import type { Scene } from "@/pipeline/script/schema";
import { latestScript } from "@/pipeline/scripts";
import { getSettings } from "@/pipeline/settings";

// 장면 생성(⑤-2): 대본의 장면마다 영상(텍스트→영상)·이미지(텍스트→이미지)를 만들어 Vercel Blob 에 저장한다.
// 장면들을 한꺼번에 요청하고 각각 끝나기를 기다린다. 일부가 실패해도 끝난 장면은 저장하고,
// 다시 시도하면 같은 대본 버전에서 아직 없는 장면만 만든다(크레딧을 두 번 쓰지 않게).

/**
 * ManyMotions 장면 하나의 예상 크레딧(추천 모델 기준). 한도 사전 검사·버튼 안내용.
 * 2026-12 실제 차감: Kling 3.0 Standard 5초 525, Seedream 4.5(편집 포함) 30. 예전 값(105·23)은 기획서 단가라 5배 낮았다.
 */
export const SCENE_CREDITS: Record<Scene["kind"], number> = { video: 525, image: 30 };

/** 장면 예상 비용: ManyMotions 는 크레딧, Gemini 는 달러(크레딧 없음). */
export interface CostEstimate {
  credits: number;
  usd: number;
}

export function sceneCost(kind: Scene["kind"], modelId: string | null): CostEstimate {
  // 영상 장면은 5초로 만든다(대본 형식 RULES.sceneSeconds, 내레이션이 더 길면 합성이 느리게 재생해 맞춘다).
  if (isGeminiModel(modelId)) return { credits: 0, usd: kind === "image" ? GEMINI_IMAGE_USD : geminiVideoUsd(5) };
  return { credits: SCENE_CREDITS[kind], usd: 0 };
}

/** 장면들의 예상 비용(설정된 영상·이미지 모델 기준). */
export function estimateScenes(scenes: Pick<Scene, "kind">[], models: Pick<RecommendedModels, "video" | "image">): CostEstimate {
  return scenes.reduce(
    (sum, scene) => {
      const cost = sceneCost(scene.kind, scene.kind === "video" ? models.video : models.image);
      return { credits: sum.credits + cost.credits, usd: sum.usd + cost.usd };
    },
    { credits: 0, usd: 0 },
  );
}

/** "약 1,050크레딧" / "약 $0.20" / "약 525크레딧 + $0.20". */
export function costLabel(cost: CostEstimate): string {
  const parts = [
    ...(cost.credits || !cost.usd ? [`${cost.credits.toLocaleString("ko-KR")}크레딧`] : []),
    ...(cost.usd ? [`$${cost.usd.toFixed(2)}`] : []),
  ];
  return `약 ${parts.join(" + ")}`;
}

/** 지금 설정으로 쓸 모델(설정 → 없으면 추천). 화면의 예상 비용 안내용. */
export async function currentModels(): Promise<RecommendedModels> {
  const [settings, probe] = await Promise.all([getSettings(), latestSuccessfulProbe()]);
  return effectiveModels(settings, probe?.catalog ?? { video: [], image: [], audio: [], other: {} });
}

export interface RenderStepDeps {
  media: Pick<McpClient, "callTool">;
  put: BlobPut;
  fetchImpl?: typeof fetch;
  headersFor?: (url: string) => Record<string, string> | undefined;
  poll?: PollOptions;
  /** Gemini 모델을 쓸 때만 필요하다(없으면 GEMINI_API_KEY 를 읽는다). */
  geminiKey?: string;
  geminiPoll?: { intervalMs: number; timeoutMs: number; sleep?: (ms: number) => Promise<void> };
}

export function defaultRenderDeps(): RenderStepDeps {
  const key = readManyMotionsKey();
  return {
    media: createManyMotionsClient(key),
    put: createBlobPut(readBlobToken()),
    headersFor: (url) => downloadHeaders(url, key),
  };
}

/**
 * 생성 요청 → 끝나기를 기다림 → Blob 으로 옮김(생성 서비스 주소는 임시). 작업이 ManyMotions 재배포로 사라지면(job_not_found)
 * 한 번만 다시 요청한다. 장면 생성과 하박 이미지가 같이 쓴다. Gemini 모델("gemini:")이면 Gemini API 로 바로 만든다.
 */
export async function generateToBlob(
  deps: RenderStepDeps,
  input: { kind: Scene["kind"]; modelId: string; params: Record<string, unknown>; pathname: string },
): Promise<{ url: string; sourceUrl: string; jobId: string | null; credits: number; attempts: number; costUsd?: number }> {
  if (isGeminiModel(input.modelId)) return generateGeminiToBlob(deps, input);
  for (let attempt = 1; ; attempt++) {
    const job = await submitMedia(deps.media, { type: input.kind, modelId: input.modelId, params: input.params });
    let url: string;
    try {
      url = await waitForMedia(deps.media, input.kind, job.jobId, deps.poll);
    } catch (error) {
      if (error instanceof JobLostError && attempt < 2) continue;
      throw error;
    }
    const sourceUrl = resolveManyMotionsUrl(url);
    const stored = await copyToBlob(sourceUrl, input.pathname, {
      put: deps.put,
      fetchImpl: deps.fetchImpl,
      headers: deps.headersFor?.(sourceUrl),
    });
    return { url: stored.url, sourceUrl, jobId: job.jobId, credits: job.credits, attempts: attempt };
  }
}

/**
 * Gemini: 영상은 Omni Flash 로 장면 길이(params.duration)만큼, 이미지는 캐릭터 참고 이미지(image_urls)를 내려받아 같이 보낸다.
 * 받은 파일을 바로 Blob 에 둔다(크레딧 0, 예상 달러를 돌려준다).
 */
async function generateGeminiToBlob(
  deps: RenderStepDeps,
  input: { kind: Scene["kind"]; modelId: string; params: Record<string, unknown>; pathname: string },
) {
  const fetchImpl = deps.fetchImpl ?? fetch;
  if (input.kind === "video") {
    const seconds = Number(input.params.duration) || 5;
    const video = await generateGeminiVideo(
      { modelId: input.modelId, prompt: String(input.params.prompt ?? ""), seconds, aspectRatio: String(input.params.aspect_ratio ?? "9:16") },
      { key: deps.geminiKey ?? readGeminiKey(), fetchImpl, poll: deps.geminiPoll },
    );
    const { url } = await deps.put(input.pathname, video.bytes, video.mimeType);
    return { url, sourceUrl: "gemini", jobId: null, credits: 0, attempts: 1, costUsd: geminiVideoUsd(seconds) };
  }
  const urls = Array.isArray(input.params.image_urls) ? (input.params.image_urls as string[]) : [];
  const references = await Promise.all(
    urls.slice(0, GEMINI_REFERENCE_MAX).map(async (url) => {
      const response = await fetchImpl(url);
      if (!response.ok) throw new Error(`캐릭터 참고 이미지를 내려받지 못했습니다(HTTP ${response.status}).`);
      return { data: Buffer.from(await response.arrayBuffer()), mimeType: response.headers.get("content-type") ?? "image/png" };
    }),
  );
  const image = await generateGeminiImage(
    {
      modelId: input.modelId,
      prompt: String(input.params.prompt ?? ""),
      references,
      aspectRatio: String(input.params.aspect_ratio ?? "9:16"),
    },
    { key: deps.geminiKey ?? readGeminiKey(), fetchImpl },
  );
  const { url } = await deps.put(input.pathname, image.bytes, image.mimeType);
  return { url, sourceUrl: "gemini", jobId: null, credits: 0, attempts: 1, costUsd: GEMINI_IMAGE_USD };
}

/** 이 대본 버전으로 이미 만든 장면(장면 번호 → 생성물). "다시 만들기"로 물린 생성물(meta.retired)은 빼서 다시 만들게 한다. */
export function scenesDone(assets: Asset[], scriptVersion: number): Map<number, Asset> {
  const done = new Map<number, Asset>();
  for (const asset of assets) {
    if ((asset.kind !== "video" && asset.kind !== "image") || asset.sceneNo === null) continue;
    if (asset.meta.scriptVersion !== scriptVersion || asset.meta.retired === true || done.has(asset.sceneNo)) continue;
    done.set(asset.sceneNo, asset);
  }
  return done;
}

/** 장면 하나 다시 만들기에서 적은 새 프롬프트(장면 번호 → 가장 최근 것). scene-redo.ts 참고. */
export function redoPrompts(assets: Asset[], scriptVersion: number): Map<number, string> {
  const prompts = new Map<number, string>();
  for (const asset of assets) {
    if (asset.sceneNo === null || asset.meta.scriptVersion !== scriptVersion || prompts.has(asset.sceneNo)) continue;
    if (asset.meta.retired === true && typeof asset.meta.redoPrompt === "string") prompts.set(asset.sceneNo, asset.meta.redoPrompt);
  }
  return prompts;
}

/** 빠진 장면이 있는가(다시 만들기로 물린 장면 포함). 영상 검토 중 장면 생성을 허용할지 정할 때 쓴다. */
export async function hasMissingScenes(episodeId: number): Promise<boolean> {
  const script = await latestScript(episodeId);
  if (!script) return false;
  const done = scenesDone(await listAssets(episodeId), script.version);
  return script.scenes.some((scene) => !done.has(scene.no));
}

export async function runRenderStep(
  episode: Episode,
  options: { progress?: (text: string) => Promise<void>; deps?: RenderStepDeps } = {},
): Promise<{ created: number; credits: number }> {
  const progress = options.progress ?? (async () => {});
  const script = await latestScript(episode.id);
  if (!script) throw new Error("대본이 없습니다. 대본을 먼저 만들고 승인하세요.");

  const assets = await listAssets(episode.id);
  const done = scenesDone(assets, script.version);
  const prompts = redoPrompts(assets, script.version);
  const todo = script.scenes.filter((scene) => !done.has(scene.no));
  if (!todo.length) {
    await progress("모든 장면이 이미 있습니다");
    return { created: 0, credits: 0 };
  }

  const [settings, probe] = await Promise.all([getSettings(), latestSuccessfulProbe()]);
  const models = effectiveModels(settings, probe?.catalog ?? { video: [], image: [], audio: [], other: {} });
  const modelFor = (kind: Scene["kind"]) => {
    const id = kind === "video" ? models.video : models.image;
    if (!id) throw new Error(`${kind === "video" ? "영상" : "이미지"} 모델이 없습니다. 설정에서 모델 목록을 새로 가져오세요.`);
    return id;
  };
  todo.forEach((scene) => modelFor(scene.kind));
  // 채널 대표 캐릭터: 켜져 있고 참고 이미지·참고 모델이 있으면, 대본에서 캐릭터 장면으로 표시한 이미지 장면에 쓴다.
  const character = withCharacterModel(activeCharacter((await getChannel(episode.channel))?.character), models);

  const estimate = estimateScenes(todo, models).credits;
  const credits = await monthlyCredits();
  if (credits.used + estimate > credits.limit) {
    throw new Error(
      `이번 달 크레딧 한도를 넘습니다(사용 ${credits.used.toLocaleString("ko-KR")} + 예상 ${estimate} > 한도 ${credits.limit.toLocaleString("ko-KR")}). 설정에서 한도를 올리거나 다음 달에 하세요.`,
    );
  }

  const deps = options.deps ?? defaultRenderDeps();
  const total = script.scenes.length;
  let finished = done.size;
  let spent = 0;
  await progress(`장면 ${todo.map((scene) => scene.no).join("·")}번 생성 요청 중`);

  const renderScene = async (planned: Scene) => {
    // 다시 만들기로 적은 프롬프트가 있으면 그걸로.
    const redo = prompts.get(planned.no);
    const scene = redo ? { ...planned, prompt: redo } : planned;
    const withRef = scene.kind === "image" && scene.character === true && character !== null;
    const modelId = withRef ? character.modelId : modelFor(scene.kind);
    const params =
      scene.kind === "video"
        ? { prompt: scene.prompt, duration: scene.seconds, aspect_ratio: "9:16" }
        : { prompt: scene.prompt, aspect_ratio: "9:16", count: 1, ...(withRef ? { image_urls: character.imageUrls } : {}) };
    const made = await generateToBlob(deps, {
      kind: scene.kind,
      modelId,
      params,
      pathname: `episodes/${episode.id}/scene-${scene.no}.${scene.kind === "video" ? "mp4" : "jpg"}`,
    });
    await saveAsset({
      episodeId: episode.id,
      kind: scene.kind,
      sceneNo: scene.no,
      model: modelId,
      mmJobId: made.jobId,
      credits: made.credits,
      url: made.url,
      meta: {
        scriptVersion: script.version,
        prompt: scene.prompt,
        sourceUrl: made.sourceUrl,
        attempts: made.attempts,
        ...(made.costUsd ? { costUsd: made.costUsd } : {}),
        ...(withRef ? { character: true } : {}),
        ...(redo ? { redo: true } : {}),
      },
    });
    finished++;
    spent += made.credits;
    await progress(`장면 ${finished}/${total} 완료 · ${spent}크레딧`);
  };

  const results = await Promise.allSettled(todo.map(renderScene));
  const failed = results.flatMap((result, index) =>
    result.status === "rejected"
      ? [`${todo[index].no}번: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`]
      : [],
  );
  if (failed.length) {
    throw new Error(
      `장면 ${failed.length}개 생성 실패 (${spent}크레딧 사용, 끝난 장면은 저장됨. 다시 시도하면 나머지만 만듭니다)\n${failed.join("\n")}`,
    );
  }
  return { created: todo.length, credits: spent };
}

/**
 * 캐릭터 참고에 쓸 모델과 보낼 참고 이미지(여러 장 모델이면 전부, 아니면 대표)까지 정한 캐릭터. 없으면 null(기존대로).
 * 이미지 모델이 Gemini 면 같은 모델이 참고 이미지(최대 GEMINI_REFERENCE_MAX 장)를 받는다.
 */
export function withCharacterModel<T extends { imageUrls: string[] }>(
  character: T | null,
  models: { image?: string | null; imageRef: string | null; imageRefMulti: boolean },
): (T & { modelId: string }) | null {
  if (character && isGeminiModel(models.image)) {
    return { ...character, modelId: models.image!, imageUrls: character.imageUrls.slice(0, GEMINI_REFERENCE_MAX) };
  }
  if (!character || !models.imageRef) return null;
  return { ...character, modelId: models.imageRef, imageUrls: referenceUrls(character.imageUrls, models.imageRefMulti) };
}
