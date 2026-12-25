"use server";

import { reeditEpisode } from "@/pipeline/reedit";
import { refresh } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { createDispatcher, createWorkflowDispatcher, dispatchAvailability } from "@/lib/github";
import { SESSION_COOKIE } from "@/lib/session";
import { deleteBlobFolder } from "@/pipeline/providers/blob";
import { getChannel } from "@/pipeline/channels";
import { fillScenesFromPicks } from "@/pipeline/clips/picks";
import { needsRecompose } from "@/pipeline/composed";
import {
  createEpisode,
  decide,
  reopenScript,
  reopenVideo,
  deleteEpisode,
  EpisodeNotFoundError,
  episodeBlobFolders,
  getEpisode,
  saveUpload,
  setPinnedComment,
  setReschedule,
  setComposeSettings,
  setScriptDirection,
  setUploadPlan,
  setVoiceSelection,
  composeSettings,
} from "@/pipeline/episodes";
import { lengthRules, parseTargetSeconds } from "@/pipeline/script/schema";
import { latestScript, NOTE_MAX, saveEditedScript, setReviewerNote } from "@/pipeline/scripts";
import { failProbe, requestProbe } from "@/pipeline/probe";
import { updateSettings } from "@/pipeline/settings";
import { isBusy, isStep, TransitionError } from "@/pipeline/status";
import { triggerStep } from "@/pipeline/trigger";
import { prepareSceneRedo } from "@/pipeline/scene-redo";
import { listVoiceSamples, missingSamples } from "@/pipeline/voice-samples";
import { findVoice, isVoiceModel } from "@/pipeline/voices";
import { parseVideoId } from "@/pipeline/youtube/links";

export async function logoutAction(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}

export type NewEpisodeState = {
  error?: string;
  topic?: string;
  outline?: string;
  direction?: string;
  targetSeconds?: number | null;
};

/** 새 에피소드를 만들고 바로 대본 생성을 시작한다(프로덕션에서만). */
export async function createEpisodeAction(_prev: NewEpisodeState, formData: FormData): Promise<NewEpisodeState> {
  await requireSession();
  const topic = String(formData.get("topic") ?? "");
  const outline = String(formData.get("outline") ?? "");
  const direction = String(formData.get("direction") ?? "");
  const targetSeconds = parseTargetSeconds(formData.get("targetSeconds"));
  const kept = { topic, outline, direction, targetSeconds };
  const channel = await getChannel(String(formData.get("channel") ?? ""));
  if (!channel) return { error: "채널을 찾을 수 없습니다.", ...kept };
  if (channel.route === "music") return { error: "음악형 채널은 음원으로 쇼츠를 만듭니다.", ...kept };

  let id: number;
  try {
    id = (await createEpisode({ topic, outline, channel: channel.slug, targetSeconds, scriptDirection: direction })).id;
  } catch (error) {
    if (error instanceof RangeError) return { error: error.message, ...kept };
    throw error;
  }
  if (dispatchAvailability().ok) {
    await triggerStep(id, "script", createDispatcher());
  }
  redirect(`/episodes/${id}`);
}

export type RunStepState = { error?: string };

/** 에피소드 화면의 "실행" · "다시 시도" 버튼. */
export async function runStepAction(_prev: RunStepState, formData: FormData): Promise<RunStepState> {
  await requireSession();
  const id = Number(formData.get("id"));
  const step = formData.get("step");
  if (!Number.isInteger(id) || id <= 0 || !isStep(step)) return { error: "잘못된 요청입니다." };

  const availability = dispatchAvailability();
  if (!availability.ok) return { error: availability.reason };
  try {
    await triggerStep(id, step, createDispatcher());
  } catch (error) {
    // 다른 탭에서 이미 시작했거나 상태가 바뀐 경우. 화면을 새로 고쳐 최신 상태를 보여 준다.
    if (error instanceof TransitionError) {
      refresh();
      return { error: error.message };
    }
    throw error;
  }
  refresh();
  return {};
}

export type SimpleState = { error?: string; saved?: boolean };

export async function reeditEpisodeAction(_prev: SimpleState, formData: FormData): Promise<SimpleState> {
  await requireSession();
  const id = Number(formData.get("id"));
  if (!Number.isSafeInteger(id) || id <= 0) return { error: "잘못된 쇼츠 번호입니다." };
  let draft: number;
  try {
    draft = await reeditEpisode(id, formData.getAll("replace").map(Number));
  } catch (error) {
    return { error: error instanceof RangeError ? error.message : "수정본을 만들지 못했습니다. 원본 파일과 저장소 연결을 확인하세요." };
  }
  redirect(`/episodes/${draft}`);
}

/** 장면 하나를 고친 프롬프트로 다시 만든다(그 장면 비용만, 버튼에 예상 비용을 보여 준다 — 누르는 것이 확인). */
export async function redoSceneAction(_prev: SimpleState, formData: FormData): Promise<SimpleState> {
  await requireSession();
  const id = Number(formData.get("id"));
  const sceneNo = Number(formData.get("sceneNo"));
  if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(sceneNo) || sceneNo <= 0) return { error: "잘못된 요청입니다." };
  const availability = dispatchAvailability();
  if (!availability.ok) return { error: availability.reason };
  try {
    await prepareSceneRedo(id, sceneNo, String(formData.get("prompt") ?? ""));
    await triggerStep(id, "render", createDispatcher());
  } catch (error) {
    if (error instanceof RangeError || error instanceof TransitionError) {
      refresh();
      return { error: error.message };
    }
    throw error;
  }
  refresh();
  return { saved: true };
}

/**
 * 쇼츠 삭제(되돌릴 수 없음). DB 를 지운 뒤 이 쇼츠의 Blob 파일을 지운다. 파일 정리가 실패해도 삭제는 그대로 둔다.
 * 유튜브에 올린 영상은 건드리지 않는다(화면에서 알린다).
 */
export async function deleteEpisodeAction(_prev: SimpleState, formData: FormData): Promise<SimpleState> {
  await requireSession();
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) return { error: "잘못된 요청입니다." };
  if (formData.get("confirm") !== "on") return { error: "되돌릴 수 없다는 것을 확인해 주세요." };
  try {
    await deleteEpisode(id);
  } catch (error) {
    if (error instanceof RangeError) return { error: error.message };
    throw error;
  }
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (token) {
    for (const folder of episodeBlobFolders(id)) {
      await deleteBlobFolder(folder, token).catch((error: unknown) =>
        console.error(`쇼츠 #${id} 파일 정리 실패(${folder}):`, error instanceof Error ? error.message : error),
      );
    }
  }
  refresh();
  return {};
}

/**
 * 작업실 "편집"의 배속·자막 크기 저장(다음 합성부터 반영). recompose 를 주면 저장한 뒤 바로 다시 합성한다(무료).
 */
export async function saveComposeSettingsAction(_prev: SimpleState, formData: FormData): Promise<SimpleState> {
  await requireSession();
  const id = episodeId(formData);
  if (!id) return { error: "잘못된 요청입니다." };
  const recompose = formData.get("recompose") === "1";
  if (recompose) {
    const availability = dispatchAvailability();
    if (!availability.ok) return { error: availability.reason };
  }
  try {
    await setComposeSettings(id, {
      narrationSpeed: Number(formData.get("narrationSpeed")),
      subtitleFont: Number(formData.get("subtitleFont")),
    });
    if (recompose) await triggerStep(id, "compose", createDispatcher());
  } catch (error) {
    refresh();
    if (error instanceof RangeError || error instanceof TransitionError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: true };
}

/** 대본 탭의 대본 방향 저장(다음 대본 생성부터 반영). */
export async function setDirectionAction(_prev: SimpleState, formData: FormData): Promise<SimpleState> {
  await requireSession();
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) return { error: "잘못된 요청입니다." };
  try {
    await setScriptDirection(id, String(formData.get("direction") ?? ""));
  } catch (error) {
    if (error instanceof RangeError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: true };
}

/** 최종 검수의 고정 댓글 초안 저장. */
export async function setPinnedCommentAction(_prev: SimpleState, formData: FormData): Promise<SimpleState> {
  await requireSession();
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) return { error: "잘못된 요청입니다." };
  try {
    await setPinnedComment(id, String(formData.get("comment") ?? ""));
  } catch (error) {
    if (error instanceof RangeError || error instanceof EpisodeNotFoundError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: true };
}

/** 설정 화면의 "모델 조회". */
export async function requestProbeAction(): Promise<SimpleState> {
  await requireSession();
  const availability = dispatchAvailability();
  if (!availability.ok) return { error: availability.reason };
  const probe = await requestProbe();
  if (!probe) {
    refresh();
    return { error: "이미 조회 중입니다. 잠시 후 결과가 표시됩니다." };
  }
  try {
    await createWorkflowDispatcher()({ step: "probe", episode_id: "" });
  } catch (error) {
    await failProbe(error instanceof Error ? error.message : String(error), probe.id);
  }
  refresh();
  return {};
}

/** 목소리 미리 듣기 샘플 만들기(Google Chirp 3 HD, 무료 한도 안). 누르는 것이 실행 확인이다. */
export async function requestVoiceSamplesAction(): Promise<SimpleState> {
  await requireSession();
  const availability = dispatchAvailability();
  if (!availability.ok) return { error: availability.reason };
  if (!missingSamples(await listVoiceSamples()).length) return { error: "샘플이 이미 모두 있습니다." };
  try {
    await createWorkflowDispatcher()({ step: "voice-samples", episode_id: "" });
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  return { saved: true };
}

/** 유튜브 성과를 지금 수집한다(무료). 보통은 매일 새벽에 저절로 한다. */
export async function collectStatsAction(): Promise<SimpleState> {
  await requireSession();
  try {
    await createWorkflowDispatcher()({ step: "stats", episode_id: "" });
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  return { saved: true };
}

export async function saveSettingsAction(_prev: SimpleState, formData: FormData): Promise<SimpleState> {
  await requireSession();
  const field = (name: string) => String(formData.get(name) ?? "");
  try {
    await updateSettings({
      videoModel: field("videoModel"),
      imageModel: field("imageModel"),
      voiceModel: field("voiceModel"),
      voice: field("voice"),
      scriptModel: field("scriptModel"),
      assistModel: field("assistModel"),
    });
  } catch (error) {
    if (error instanceof RangeError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: true };
}

function episodeId(formData: FormData): number | null {
  const id = Number(formData.get("id"));
  return Number.isInteger(id) && id > 0 ? id : null;
}

function note(formData: FormData): string {
  return String(formData.get("note") ?? "")
    .trim()
    .slice(0, NOTE_MAX);
}

/** 대본 승인(메모 선택). 승인한 대본 버전에 메모를 남긴다. */
export async function approveScriptAction(_prev: SimpleState, formData: FormData): Promise<SimpleState> {
  await requireSession();
  const id = episodeId(formData);
  const script = id ? await latestScript(id) : null;
  if (!id || !script) return { error: "대본을 찾을 수 없습니다." };
  let approved;
  try {
    approved = await decide(id, "approve-script");
  } catch (error) {
    refresh();
    if (error instanceof TransitionError) return { error: error.message };
    throw error;
  }
  await setReviewerNote(script.id, note(formData) || null);
  // 편집형(clips 길): 고른 클립으로 장면을 채운다. 채택이 아직이면 채택이 끝날 때 채운다.
  await fillScenesFromPicks(approved).catch((error: unknown) => {
    console.warn(`장면 채우기 실패: ${error instanceof Error ? error.message : String(error)}`);
  });
  refresh();
  return {};
}

/** 대본 반려: 메모(필수)를 남기고 메모를 반영한 새 대본 생성을 시작한다. */
export async function rejectScriptAction(_prev: SimpleState, formData: FormData): Promise<SimpleState> {
  await requireSession();
  const id = episodeId(formData);
  const text = note(formData);
  if (!text) return { error: "무엇을 고쳐야 하는지 메모를 남겨 주세요. 다음 대본에 반영됩니다." };
  const script = id ? await latestScript(id) : null;
  if (!id || !script) return { error: "대본을 찾을 수 없습니다." };
  try {
    await decide(id, "reject-script");
  } catch (error) {
    refresh();
    if (error instanceof TransitionError) return { error: error.message };
    throw error;
  }
  await setReviewerNote(script.id, text);
  if (dispatchAvailability().ok) await triggerStep(id, "script", createDispatcher());
  refresh();
  return {};
}

/** 승인한 대본을 다시 고치기: 대본 검토로 되돌린다(만든 내레이션·장면은 남는다). */
export async function reopenScriptAction(_prev: SimpleState, formData: FormData): Promise<SimpleState> {
  await requireSession();
  const id = episodeId(formData);
  if (!id) return { error: "잘못된 요청입니다." };
  try {
    await reopenScript(id);
  } catch (error) {
    refresh();
    if (error instanceof TransitionError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: true };
}

/** 승인한(올린) 영상을 영상 검토로 되돌린다. */
export async function reopenVideoAction(_prev: SimpleState, formData: FormData): Promise<SimpleState> {
  await requireSession();
  const id = episodeId(formData);
  if (!id) return { error: "잘못된 요청입니다." };
  try {
    await reopenVideo(id);
  } catch (error) {
    refresh();
    if (error instanceof TransitionError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: true };
}

/** 대본 직접 수정: 내레이션·제목·설명란·해시태그를 고친 새 버전을 저장한다(승인은 따로). */
export async function editScriptAction(_prev: SimpleState, formData: FormData): Promise<SimpleState> {
  await requireSession();
  const id = episodeId(formData);
  const [episode, script] = id ? await Promise.all([getEpisode(id), latestScript(id)]) : [null, null];
  if (!id || !episode || !script) return { error: "대본을 찾을 수 없습니다." };
  if (episode.status !== "script_review" || isBusy(episode)) {
    refresh();
    return { error: "대본 검토 중일 때만 수정할 수 있습니다." };
  }
  const channel = await getChannel(episode.channel);
  try {
    await saveEditedScript(
      script,
      {
        narrations: script.scenes.map((scene) => String(formData.get(`narration_${scene.no}`) ?? "")),
        title: String(formData.get("title") ?? ""),
        description: String(formData.get("description") ?? ""),
        tags: String(formData.get("tags") ?? ""),
      },
      lengthRules(episode.targetSeconds, { speed: composeSettings(episode, channel).narrationSpeed, range: channel?.lengthRange }),
      channel?.descriptionFooter,
    );
  } catch (error) {
    if (error instanceof RangeError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: true };
}

/** 고른 목소리로 내레이션 생성을 시작한다(목소리를 바꿔 다시 만들 때도 같은 버튼). */
export async function narrationAction(_prev: RunStepState, formData: FormData): Promise<RunStepState> {
  await requireSession();
  const id = Number(formData.get("id"));
  const voice = findVoice(String(formData.get("voiceId") ?? ""));
  const model = formData.get("voiceModel");
  if (!Number.isInteger(id) || id <= 0 || !voice || !isVoiceModel(model)) return { error: "잘못된 요청입니다." };

  const availability = dispatchAvailability();
  if (!availability.ok) return { error: availability.reason };
  const episode = await getEpisode(id);
  if (!episode) return { error: "쇼츠를 찾을 수 없습니다." };
  if (isBusy(episode)) return { error: "진행 중인 단계가 끝난 뒤에 다시 시도하세요." };

  await setVoiceSelection(id, voice.id, model);
  try {
    await triggerStep(id, "voice", createDispatcher());
  } catch (error) {
    if (error instanceof TransitionError) {
      refresh();
      return { error: error.message };
    }
    throw error;
  }
  refresh();
  return {};
}

/** 합성된 영상을 승인한다(영상 검토 → 업로드 대기). */
export async function approveVideoAction(_prev: SimpleState, formData: FormData): Promise<SimpleState> {
  await requireSession();
  const id = episodeId(formData);
  const episode = id ? await getEpisode(id) : null;
  if (!id || !episode) return { error: "잘못된 요청입니다." };
  if (await needsRecompose(episode)) {
    refresh();
    return { error: "합성한 뒤 장면을 바꿨습니다. 다시 합성(무료)한 영상을 확인하고 승인하세요." };
  }
  try {
    await decide(id, "approve-video");
  } catch (error) {
    refresh();
    if (error instanceof TransitionError) return { error: error.message };
    throw error;
  }
  refresh();
  return {};
}

/** 유튜브에 직접 올린 뒤 "올렸어요": 업로드 대기 → 업로드 완료. 영상 링크를 주면 함께 기록한다. */
export async function markUploadedAction(_prev: SimpleState, formData: FormData): Promise<SimpleState> {
  await requireSession();
  const id = episodeId(formData);
  if (!id) return { error: "잘못된 요청입니다." };
  const link = String(formData.get("link") ?? "").trim();
  const videoId = link ? parseVideoId(link) : null;
  if (link && !videoId) return { error: "유튜브 영상 링크가 아닙니다. 비워 두거나 공유 링크(youtu.be/…)를 넣으세요." };
  try {
    await decide(id, "mark-uploaded");
  } catch (error) {
    refresh();
    if (error instanceof TransitionError) return { error: error.message };
    throw error;
  }
  if (videoId) await saveUpload(id, videoId, "public");
  refresh();
  return {};
}

const UPLOAD_CHOICES = { public: "public", unlisted: "unlisted", private: "private", scheduled: "private" } as const;

/**
 * 유튜브 자동 업로드: 공개 상태(공개·일부 공개·비공개·예약 공개)를 정하고 업로드를 시작한다(무료, 누르는 것이 확인).
 * 예약 시각은 한국 시간(datetime-local)으로 받는다.
 */
export async function uploadAction(_prev: SimpleState, formData: FormData): Promise<SimpleState> {
  await requireSession();
  const id = episodeId(formData);
  const choice = String(formData.get("privacy") ?? "");
  if (!id || !(choice in UPLOAD_CHOICES)) return { error: "공개 상태를 고르세요." };
  const privacy = UPLOAD_CHOICES[choice as keyof typeof UPLOAD_CHOICES];
  const when = String(formData.get("publishAt") ?? "");
  const scheduledAt = choice === "scheduled" ? new Date(`${when}:00+09:00`) : null;
  if (scheduledAt && Number.isNaN(scheduledAt.getTime())) return { error: "예약 공개 시각을 고르세요." };

  const availability = dispatchAvailability();
  if (!availability.ok) return { error: availability.reason };
  // 채널이 여럿이라 올릴 유튜브 채널을 확인할 수 없으면 올리지 않는다.
  const episode = await getEpisode(id);
  const channel = episode ? await getChannel(episode.channel) : null;
  if (!channel?.youtubeChannelId) return { error: "채널 설정에 유튜브 채널 ID 를 먼저 넣으세요." };
  try {
    await setUploadPlan(id, privacy, scheduledAt);
    await triggerStep(id, "upload", createDispatcher());
  } catch (error) {
    refresh();
    if (error instanceof RangeError || error instanceof TransitionError) return { error: error.message };
    throw error;
  }
  refresh();
  return {};
}

/** 업로드 큐: 예약 공개로 올린 영상의 공개 시각을 바꾼다(Actions 가 YouTube 에 반영, 무료). */
export async function rescheduleAction(_prev: SimpleState, formData: FormData): Promise<SimpleState> {
  await requireSession();
  const id = episodeId(formData);
  const at = new Date(`${String(formData.get("publishAt") ?? "")}:00+09:00`);
  if (!id || Number.isNaN(at.getTime())) return { error: "새 공개 시각을 고르세요." };
  const availability = dispatchAvailability();
  if (!availability.ok) return { error: availability.reason };
  try {
    await setReschedule(id, at);
    await triggerStep(id, "reschedule", createDispatcher());
  } catch (error) {
    refresh();
    if (error instanceof RangeError || error instanceof TransitionError) return { error: error.message };
    throw error;
  }
  refresh();
  return {};
}
