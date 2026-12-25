"use server";

import { refresh } from "next/cache";
import { parseTargetSeconds } from "@/pipeline/script/schema";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { createDispatcher, createWorkflowDispatcher, dispatchAvailability } from "@/lib/github";
import { planAutopilot } from "@/pipeline/autopilot/plan";
import { isRunActive, listRuns } from "@/pipeline/autopilot/store";
import { changeCharacterImages, getChannel, updateAutopilot, updateChannel, updateCharacter, updateIdeaSettings, updateTrendKeywords } from "@/pipeline/channels";
import { setPoolKeywords } from "@/pipeline/clips/pool";
import { failAdopt, requestAdopt } from "@/pipeline/clips/store";
import { createEpisode } from "@/pipeline/episodes";
import { deleteExample, isExampleVerdict, saveIdeaExample, saveScriptExample } from "@/pipeline/examples";
import { createEpisodeFromIdea } from "@/pipeline/ideas/stories";
import { decideIdea, failIdeaRun, isEditablePromptKey, listCategories, requestIdeaRun, claimIdea } from "@/pipeline/ideas/store";
import { musicEpisodeFromIdea } from "@/pipeline/music/from-idea";
import { savePrompt } from "@/pipeline/prompts";
import { triggerStep } from "@/pipeline/trigger";

export type ChannelSettingsState = { error?: string; saved?: boolean };

/** 채널 설정 저장: 이름·아이콘·기본 제작 방식·유튜브 채널 ID. */
export async function updateChannelAction(_prev: ChannelSettingsState, formData: FormData): Promise<ChannelSettingsState> {
  await requireSession();
  try {
    await updateChannel(String(formData.get("slug") ?? ""), {
      name: String(formData.get("name") ?? ""),
      emoji: String(formData.get("emoji") ?? ""),
      defaultSeconds: parseTargetSeconds(formData.get("defaultSeconds")),
      lengthRange: {
        min: Number(formData.get("lengthMin")),
        target: Number(formData.get("lengthTarget")),
        max: Number(formData.get("lengthMax")),
      },
      youtubeChannelId: String(formData.get("youtubeChannelId") ?? ""),
      descriptionFooter: String(formData.get("descriptionFooter") ?? ""),
      videoNotice: String(formData.get("videoNotice") ?? ""),
      subtitleFont: Number(formData.get("subtitleFont")),
      narrationSpeed: Number(formData.get("narrationSpeed")),
    });
  } catch (error) {
    if (error instanceof RangeError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: true };
}

// ── 추천(기획안) ─────────────────────────────────────────

/** 채널 대표 캐릭터의 이름·설명·표현 지침·사용 여부. */
export async function updateCharacterAction(_prev: ChannelSettingsState, formData: FormData): Promise<ChannelSettingsState> {
  await requireSession();
  try {
    await updateCharacter(String(formData.get("slug") ?? ""), {
      name: String(formData.get("name") ?? ""),
      description: String(formData.get("description") ?? ""),
      imageNotes: String(formData.get("imageNotes") ?? ""),
      enabled: formData.get("enabled") === "on",
    });
  } catch (error) {
    if (error instanceof RangeError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: true };
}

/** 캐릭터 참고 이미지: 브라우저가 Blob 에 올린 이미지 추가(add)·지우기(remove)·대표로(primary). 이 채널 폴더의 주소만. */
export async function changeCharacterImageAction(input: {
  slug: string;
  op: "add" | "remove" | "primary";
  url: string;
}): Promise<ChannelSettingsState> {
  await requireSession();
  if (!["add", "remove", "primary"].includes(input.op)) return { error: "잘못된 요청입니다." };
  try {
    await changeCharacterImages(String(input.slug), input.op, String(input.url));
  } catch (error) {
    if (error instanceof RangeError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: true };
}

export type IdeaActionState = { error?: string; saved?: boolean };

function positiveId(value: FormDataEntryValue | null): number | null {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** "지금 추천 받기": 추천 실행을 요청하고 Actions 를 부른다(Claude 비용, 누르는 것이 확인). */
export async function requestIdeasAction(_prev: IdeaActionState, formData: FormData): Promise<IdeaActionState> {
  await requireSession();
  const channel = await getChannel(String(formData.get("slug") ?? ""));
  if (!channel) return { error: "채널을 찾을 수 없습니다." };
  if (channel.route !== "clips" && !(await listCategories(channel.slug)).length) {
    return { error: "이 채널은 카테고리가 없어 추천을 만들 수 없습니다." };
  }
  const availability = dispatchAvailability();
  if (!availability.ok) return { error: availability.reason };
  let runId: number;
  try {
    runId = (await requestIdeaRun(channel.slug, "manual")).id;
  } catch (error) {
    refresh();
    if (error instanceof RangeError) return { error: error.message };
    throw error;
  }
  try {
    await createWorkflowDispatcher()({ step: "ideas", idea_run_id: String(runId) });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    await failIdeaRun(runId, reason);
    refresh();
    return { error: reason };
  }
  refresh();
  return {};
}

/** 저장·폐기(폐기한 것 되살리기는 저장). */
export async function decideIdeaAction(_prev: IdeaActionState, formData: FormData): Promise<IdeaActionState> {
  await requireSession();
  const id = positiveId(formData.get("id"));
  const decision = formData.get("decision");
  if (!id || (decision !== "saved" && decision !== "discarded")) return { error: "잘못된 요청입니다." };
  try {
    await decideIdea(id, decision);
  } catch (error) {
    refresh();
    if (error instanceof RangeError) return { error: error.message };
    throw error;
  }
  refresh();
  return {};
}

/**
 * 기획안으로 에피소드를 만들고 대본 생성을 시작한다(근거 조사·대본 Claude 비용, 누르는 것이 확인).
 * 생성형 기획안은 생성형 에피소드로, 편집형 스토리 후보는 고른 소재가 장면 순서대로 들어간 편집형 에피소드로 만든다
 * (소재는 채택해서 저장하고, 대본은 그 화면에 맞춰 쓴다).
 */
export async function createFromIdeaAction(_prev: IdeaActionState, formData: FormData): Promise<IdeaActionState> {
  await requireSession();
  const id = positiveId(formData.get("id"));
  if (!id) return { error: "잘못된 요청입니다." };
  const title = String(formData.get("title") ?? "");
  const outline = String(formData.get("outline") ?? "");
  const scriptDirection = String(formData.get("direction") ?? "");
  let episodeId = 0;
  let adoptCollection: number | null = null;
  let music = false;
  try {
    await claimIdea(id, async (idea) => {
      music = (await getChannel(idea.channel))?.route === "music";
      if (music) {
        // 하박: 음원은 사용자가 Suno 로 만들어 올린다. 대본 단계가 없어 바로 음원 올리기로 간다(비용 없음).
        const fields = musicEpisodeFromIdea(idea, { title, outline, direction: scriptDirection });
        episodeId = (await createEpisode({ ...fields, route: "music", channel: idea.channel })).id;
      } else {
        ({ episodeId, collectionId: adoptCollection } = await createEpisodeFromIdea(idea, {
          title,
          outline,
          scriptDirection,
          targetSeconds: parseTargetSeconds(formData.get("targetSeconds")),
        }));
      }
      return episodeId;
    });
  } catch (error) {
    refresh();
    if (error instanceof RangeError) return { error: error.message };
    throw error;
  }
  if (music) redirect(`/episodes/${episodeId}?tab=audio`);
  if (dispatchAvailability().ok) {
    // 스토리 소재를 내려받아 저장한다(무료). 대본과 같이 돌고, 대본 승인 뒤 장면을 채운다.
    if (adoptCollection && (await requestAdopt(adoptCollection))) {
      try {
        await createWorkflowDispatcher()({ step: "clips-adopt", collection_id: String(adoptCollection) });
      } catch (error) {
        await failAdopt(adoptCollection, error instanceof Error ? error.message : String(error));
      }
    }
    await triggerStep(episodeId, "script", createDispatcher());
  }
  redirect(`/episodes/${episodeId}`);
}

/** 자동 추천 켜기·끄기와 주기. 켜는 것이 매일 실행의 비용 승인이다. */
export async function ideaSettingsAction(_prev: IdeaActionState, formData: FormData): Promise<IdeaActionState> {
  await requireSession();
  try {
    await updateIdeaSettings(String(formData.get("slug") ?? ""), {
      auto: formData.get("auto") === "on",
      everyDays: Number(formData.get("everyDays")),
    });
  } catch (error) {
    if (error instanceof RangeError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: true };
}

/** 자동 운전 설정과 채널 목소리. 켜는 것이 정기 실행 비용의 승인이다(월 한도까지). */
export async function saveAutopilotAction(_prev: IdeaActionState, formData: FormData): Promise<IdeaActionState> {
  await requireSession();
  try {
    await updateAutopilot(String(formData.get("slug") ?? ""), {
      enabled: formData.get("enabled") === "on",
      everyDays: Number(formData.get("everyDays")),
      hour: Number(formData.get("hour")),
      monthlyUsd: Number(formData.get("monthlyUsd")),
      voiceId: String(formData.get("voiceId") ?? ""),
      subtitleFont: Number(formData.get("subtitleFont")),
      narrationSpeed: Number(formData.get("narrationSpeed")),
    });
  } catch (error) {
    if (error instanceof RangeError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: true };
}

/** 지금 한 편 만들기: 주기와 관계없이 한 편을 끝까지 만들어 다음 공개 시각에 예약한다(버튼에 예상 비용, 누르는 것이 확인). */
export async function makeShortNowAction(_prev: IdeaActionState, formData: FormData): Promise<IdeaActionState> {
  await requireSession();
  const channel = await getChannel(String(formData.get("slug") ?? ""));
  if (!channel) return { error: "채널을 찾을 수 없습니다." };
  const availability = dispatchAvailability();
  if (!availability.ok) return { error: availability.reason };
  if ((await listRuns(channel.slug, 1)).some((run) => isRunActive(run))) return { error: "이미 만드는 중입니다." };
  const [plan] = await planAutopilot(channel.slug);
  if (!plan.make) return { error: plan.reason };
  try {
    await createWorkflowDispatcher(process.env, fetch, "autopilot.yml")({ channel: channel.slug });
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  return { saved: true };
}

/** 추천·대본 프롬프트 저장(새 버전). 되돌리기도 예전 내용을 이 액션으로 다시 저장한다. */
export async function savePromptAction(_prev: IdeaActionState, formData: FormData): Promise<IdeaActionState> {
  await requireSession();
  const key = String(formData.get("key") ?? "");
  if (!(await isEditablePromptKey(key))) return { error: "잘못된 요청입니다." };
  try {
    await savePrompt(key, String(formData.get("body") ?? ""));
  } catch (error) {
    if (error instanceof RangeError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: true };
}

/** 소재 풀 검색어 저장(편집형 채널). */
export async function savePoolKeywordsAction(_prev: IdeaActionState, formData: FormData): Promise<IdeaActionState> {
  await requireSession();
  const channel = await getChannel(String(formData.get("slug") ?? ""));
  if (!channel || channel.route !== "clips") return { error: "잘못된 요청입니다." };
  try {
    await setPoolKeywords(channel.slug, String(formData.get("keywords") ?? ""));
  } catch (error) {
    if (error instanceof RangeError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: true };
}

// ── 참고 사례(좋은 예·피할 예) ─────────────────────────────

/** 추천 기획안이나 쇼츠 대본을 참고 사례로 저장한다(다시 누르면 판정·메모를 바꾼다). */
export async function saveExampleAction(_prev: IdeaActionState, formData: FormData): Promise<IdeaActionState> {
  await requireSession();
  const id = positiveId(formData.get("sourceId"));
  const kind = formData.get("kind");
  const verdict = formData.get("verdict");
  if (!id || (kind !== "idea" && kind !== "script") || !isExampleVerdict(verdict)) return { error: "잘못된 요청입니다." };
  const note = String(formData.get("note") ?? "");
  try {
    if (kind === "idea") await saveIdeaExample(id, verdict, note);
    else await saveScriptExample(id, verdict, note);
  } catch (error) {
    if (error instanceof RangeError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: true };
}

export async function deleteExampleAction(_prev: IdeaActionState, formData: FormData): Promise<IdeaActionState> {
  await requireSession();
  const id = positiveId(formData.get("id"));
  if (!id) return { error: "잘못된 요청입니다." };
  await deleteExample(id);
  refresh();
  return { saved: true };
}

/** 트렌드에서 지켜볼 검색어(줄바꿈이나 쉼표로 나눔). */
export async function saveTrendKeywordsAction(_prev: IdeaActionState, formData: FormData): Promise<IdeaActionState> {
  await requireSession();
  try {
    await updateTrendKeywords(String(formData.get("slug") ?? ""), String(formData.get("keywords") ?? "").split(/[\n,]/));
  } catch (error) {
    if (error instanceof RangeError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: true };
}

/** 트렌드를 지금 다시 모은다(무료). 보통은 저절로 한다. */
export async function collectTrendsAction(): Promise<IdeaActionState> {
  await requireSession();
  try {
    await createWorkflowDispatcher(process.env, fetch, "trends.yml")({ force: "true" });
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  return { saved: true };
}
