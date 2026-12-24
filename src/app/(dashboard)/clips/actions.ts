"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { createDispatcher, createWorkflowDispatcher, dispatchAvailability } from "@/lib/github";
import { fillSceneWithClip, removeSceneClip, saveFraming } from "@/pipeline/clips/episode";
import { pickRange, savePicks } from "@/pipeline/clips/picks";
import { failSceneReset, requestSceneReset } from "@/pipeline/clips/scene-reset";
import { applySwap, canSwapScenes, chooseSwap } from "@/pipeline/clips/swap";
import { parseTargetSeconds } from "@/pipeline/script/schema";
import { getChannel } from "@/pipeline/channels";
import { createEpisode, getEpisode, setOutline, setScriptDirection } from "@/pipeline/episodes";
import { TransitionError } from "@/pipeline/status";
import { triggerStep } from "@/pipeline/trigger";
import {
  createSearchCollection,
  failAdopt,
  failCollection,
  requestAdopt,
  requeueCollection,
  setDailyEnabled,
  swapClip,
  TOPIC_MAX,
} from "@/pipeline/clips/store";

export type ClipActionState = { error?: string; topic?: string };

function positiveId(value: FormDataEntryValue | null): number | null {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

async function dispatchClips(step: "clips" | "clips-adopt", id: number): Promise<string | null> {
  try {
    await createWorkflowDispatcher()({ step, collection_id: String(id) });
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** 실패했거나 멈춘 수집을 다시 실행한다. */
export async function retryCollectAction(_prev: ClipActionState, formData: FormData): Promise<ClipActionState> {
  await requireSession();
  const id = positiveId(formData.get("id"));
  if (!id) return { error: "잘못된 요청입니다." };
  const availability = dispatchAvailability();
  if (!availability.ok) return { error: availability.reason };
  if (!(await requeueCollection(id))) {
    refresh();
    return { error: "이미 진행 중이거나 끝난 수집입니다." };
  }
  const failure = await dispatchClips("clips", id);
  if (failure) await failCollection(id, failure);
  refresh();
  return {};
}

/** [교체]: 선택된 클립을 교체 후보로 바꾼다(소스 API 를 다시 부르지 않는다). */
export async function swapClipAction(_prev: ClipActionState, formData: FormData): Promise<ClipActionState> {
  await requireSession();
  const id = positiveId(formData.get("id"));
  const selected = positiveId(formData.get("selected"));
  const alternate = positiveId(formData.get("alternate"));
  if (!id || !selected || !alternate) return { error: "잘못된 요청입니다." };
  try {
    await swapClip(id, selected, alternate);
  } catch (error) {
    refresh();
    if (error instanceof RangeError) return { error: error.message };
    throw error;
  }
  refresh();
  return {};
}

/** [채택]: 선택된 클립을 내려받아 mp4 로 바꾼 뒤 Blob 에 저장한다(Actions). */
export async function adoptClipsAction(_prev: ClipActionState, formData: FormData): Promise<ClipActionState> {
  await requireSession();
  const id = positiveId(formData.get("id"));
  if (!id) return { error: "잘못된 요청입니다." };
  const availability = dispatchAvailability();
  if (!availability.ok) return { error: availability.reason };
  if (!(await requestAdopt(id))) {
    refresh();
    return { error: "수집이 끝나지 않았거나 이미 채택 중입니다." };
  }
  const failure = await dispatchClips("clips-adopt", id);
  if (failure) await failAdopt(id, failure);
  refresh();
  return {};
}

/** 편집형 소재 풀 매일 채우기 켜기/끄기(무료 소스만, Claude 비용 없음). */
export async function setDailyAction(_prev: ClipActionState, formData: FormData): Promise<ClipActionState> {
  await requireSession();
  await setDailyEnabled(formData.get("enabled") === "1");
  refresh();
  return {};
}

/** 에피소드 장면을 채택한 클립으로 채운다(무료). */
export async function fillSceneAction(_prev: ClipActionState, formData: FormData): Promise<ClipActionState> {
  await requireSession();
  const id = positiveId(formData.get("id"));
  const sceneNo = positiveId(formData.get("scene"));
  const clipId = positiveId(formData.get("clip"));
  const episode = id ? await getEpisode(id) : null;
  if (!episode || !sceneNo || !clipId) return { error: "잘못된 요청입니다." };
  try {
    await fillSceneWithClip(episode, sceneNo, clipId);
  } catch (error) {
    refresh();
    if (error instanceof RangeError) return { error: error.message };
    throw error;
  }
  refresh();
  return {};
}

export async function removeSceneClipAction(_prev: ClipActionState, formData: FormData): Promise<ClipActionState> {
  await requireSession();
  const id = positiveId(formData.get("id"));
  const assetId = positiveId(formData.get("asset"));
  const episode = id ? await getEpisode(id) : null;
  if (!episode || !assetId) return { error: "잘못된 요청입니다." };
  try {
    await removeSceneClip(episode, assetId);
  } catch (error) {
    refresh();
    if (error instanceof RangeError) return { error: error.message };
    throw error;
  }
  refresh();
  return {};
}

/** 장면 하나의 소재를 새로 찾는다(무료 소스. 한국어 검색어만 Claude 로 영어로 바꾼다). */
export async function searchSceneAction(_prev: ClipActionState, formData: FormData): Promise<ClipActionState> {
  await requireSession();
  const id = positiveId(formData.get("id"));
  const sceneNo = positiveId(formData.get("scene"));
  const topic = String(formData.get("keyword") ?? "");
  const episode = id ? await getEpisode(id) : null;
  if (!episode || !sceneNo) return { error: "잘못된 요청입니다." };
  if (!canSwapScenes(episode)) return { error: "대본이 나온 뒤, 영상을 승인하기 전, 진행 중인 단계가 없을 때 바꿀 수 있습니다.", topic };
  const availability = dispatchAvailability();
  if (!availability.ok) return { error: availability.reason, topic };
  let collection;
  try {
    collection = await createSearchCollection(topic, { episodeId: episode.id, sceneNo });
  } catch (error) {
    if (error instanceof RangeError) return { error: error.message, topic };
    throw error;
  }
  const failure = await dispatchClips("clips", collection.id);
  if (failure) await failCollection(collection.id, failure);
  refresh();
  return { topic };
}

/** 대본은 두고 모든 장면의 소재를 새로 찾아 바꾼다(Claude 검색어·고르기 비용, 누르는 것이 확인). */
export async function resetScenesAction(_prev: ClipActionState, formData: FormData): Promise<ClipActionState> {
  await requireSession();
  const id = positiveId(formData.get("id"));
  const episode = id ? await getEpisode(id) : null;
  if (!episode) return { error: "잘못된 요청입니다." };
  const availability = dispatchAvailability();
  if (!availability.ok) return { error: availability.reason };
  try {
    await requestSceneReset(episode);
  } catch (error) {
    refresh();
    if (error instanceof RangeError) return { error: error.message };
    throw error;
  }
  try {
    await createWorkflowDispatcher()({ step: "clips-reset", episode_id: String(episode.id) });
  } catch (error) {
    await failSceneReset(episode.id, error instanceof Error ? error.message : String(error));
  }
  refresh();
  return {};
}

/** 고른 소재로 장면을 바꾼다(무료). 아직 저장하지 않은 소재면 내려받아 저장한 뒤 바꾼다(Actions). */
export async function swapSceneAction(_prev: ClipActionState, formData: FormData): Promise<ClipActionState> {
  await requireSession();
  const id = positiveId(formData.get("id"));
  const sceneNo = positiveId(formData.get("scene"));
  const clipId = positiveId(formData.get("clip"));
  const episode = id ? await getEpisode(id) : null;
  if (!episode || !sceneNo || !clipId) return { error: "잘못된 요청입니다." };
  const availability = dispatchAvailability();
  if (!availability.ok) return { error: availability.reason };
  try {
    const { collectionId, adopt } = await chooseSwap(episode, sceneNo, clipId);
    if (!adopt) await applySwap(collectionId);
    else if (await requestAdopt(collectionId)) {
      const failure = await dispatchClips("clips-adopt", collectionId);
      if (failure) await failAdopt(collectionId, failure);
    }
  } catch (error) {
    refresh();
    if (error instanceof RangeError) return { error: error.message };
    throw error;
  }
  refresh();
  return {};
}

// ── 편집형(clips 길) ─────────────────────────────────────────

export type ClipsEpisodeState = { error?: string; topic?: string; related?: string; targetSeconds?: number | null };

/** 편집형: 에피소드를 만들고 주제·연관 단어로 무료 영상을 찾는다(Claude Haiku 키워드 1회, 누르는 것이 확인). */
export async function createClipsEpisodeAction(_prev: ClipsEpisodeState, formData: FormData): Promise<ClipsEpisodeState> {
  await requireSession();
  const topic = String(formData.get("topic") ?? "");
  const related = String(formData.get("related") ?? "");
  const targetSeconds = parseTargetSeconds(formData.get("targetSeconds"));
  // 에피소드를 만들기 전에 수집 쪽 길이 제한을 먼저 본다(에피소드만 남지 않게).
  const kept = { topic, related, targetSeconds };
  if (topic.trim().length > TOPIC_MAX) return { error: `주제는 ${TOPIC_MAX}자 이내로 입력하세요.`, ...kept };
  if (related.trim().length > TOPIC_MAX) return { error: `연관 단어는 ${TOPIC_MAX}자 이내로 입력하세요.`, ...kept };
  const channel = await getChannel(String(formData.get("channel") ?? ""));
  if (!channel) return { error: "채널을 찾을 수 없습니다.", ...kept };
  if (channel.route === "music") return { error: "음악형 채널은 음원으로 쇼츠를 만듭니다.", ...kept };

  let episodeId: number;
  let collectionId: number;
  try {
    episodeId = (await createEpisode({ topic, outline: "", route: "clips", channel: channel.slug, targetSeconds })).id;
    collectionId = (await createSearchCollection(topic, { related, episodeId })).id;
  } catch (error) {
    if (error instanceof RangeError) return { error: error.message, ...kept };
    throw error;
  }
  // 실행할 수 없는 환경(프리뷰·로컬)이면 이유를 남겨 둔다. 화면에서 다시 시도할 수 있다.
  const availability = dispatchAvailability();
  const failure = availability.ok ? await dispatchClips("clips", collectionId) : availability.reason;
  if (failure) await failCollection(collectionId, failure);
  redirect(`/episodes/${episodeId}`);
}

export type PickState = {
  error?: string;
  concept?: string;
  outline?: string;
  direction?: string;
  scenes?: Record<string, string>;
};

/**
 * 소재 찾기 결과에서 장면마다 쓸 클립을 고르고 컨셉·목차를 적는다.
 * 고른 클립만 채택(내려받아 저장, 무료)하고 대본 생성을 시작한다(Claude 비용, 누르는 것이 확인).
 */
export async function pickClipsAction(_prev: PickState, formData: FormData): Promise<PickState> {
  await requireSession();
  const id = positiveId(formData.get("id"));
  const concept = String(formData.get("concept") ?? "").trim();
  const outline = String(formData.get("outline") ?? "").trim();
  const direction = String(formData.get("direction") ?? "");
  const episode = id ? await getEpisode(id) : null;
  if (!episode) return { error: "쇼츠를 찾을 수 없습니다." };
  const { min, max } = pickRange(episode);
  const scenes: Record<string, string> = {};
  const order: number[] = [];
  for (const [key, value] of formData.entries()) {
    if (!key.startsWith("scene-") || !value) continue;
    scenes[key] = String(value);
    const sceneNo = Number(value);
    const clipId = positiveId(key.slice("scene-".length));
    if (!clipId || !Number.isInteger(sceneNo) || sceneNo < 1 || sceneNo > max) return { error: "잘못된 요청입니다." };
    if (order[sceneNo - 1]) return { error: `장면 ${sceneNo}에 클립이 두 개 골라졌습니다.`, concept, outline, direction, scenes };
    order[sceneNo - 1] = clipId;
  }
  const kept = { concept, outline, direction, scenes };
  // 1번부터 차례로 채운다(자동 길이면 min~max 개 중 고른 만큼).
  const count = Math.max(order.length, min);
  const missing = Array.from({ length: count }, (_, i) => i + 1).filter((no) => !order[no - 1]);
  if (missing.length) return { error: `장면 ${missing.join(", ")}에 쓸 클립을 고르세요(1번부터 차례로).`, ...kept };
  if (!concept && !outline) return { error: "영상 컨셉이나 목차를 적어 주세요.", ...kept };

  const availability = dispatchAvailability();
  if (!availability.ok) return { error: availability.reason, ...kept };

  let picks;
  try {
    picks = await savePicks(episode, order);
    await setOutline(episode.id, [concept && `컨셉: ${concept}`, outline].filter(Boolean).join("\n\n"));
    await setScriptDirection(episode.id, direction);
  } catch (error) {
    refresh();
    if (error instanceof RangeError) return { error: error.message, ...kept };
    throw error;
  }

  // 고른 클립 중 아직 저장하지 않은 것만 채택한다(채택 중이면 그 실행이 이어서 받는다). 장면에서 바꾼 소재는 수집이 다르다.
  for (const collectionId of new Set(picks.filter((clip) => !clip.blobUrl).map((clip) => clip.collectionId))) {
    if (!(await requestAdopt(collectionId))) continue;
    const failure = await dispatchClips("clips-adopt", collectionId);
    if (failure) await failAdopt(collectionId, failure);
  }
  try {
    await triggerStep(episode.id, "script", createDispatcher());
  } catch (error) {
    refresh();
    if (error instanceof TransitionError) return { error: error.message, ...kept };
    throw error;
  }
  refresh();
  return {};
}

export async function saveFramingAction(_prev: { error?: string; saved?: boolean }, data: FormData): Promise<{ error?: string; saved?: boolean }> {
  await requireSession();
  const id = positiveId(data.get("id"));
  const asset = positiveId(data.get("asset"));
  const value = String(data.get("framing"));
  if (!id || !asset || value.length > 5000) return { error: "장면과 구도를 확인해 주세요." };
  try {
    await saveFraming(id, asset, JSON.parse(value));
  } catch (error) {
    return { error: error instanceof RangeError ? error.message : "구도를 저장하지 못했습니다." };
  }
  refresh();
  return { saved: true };
}
