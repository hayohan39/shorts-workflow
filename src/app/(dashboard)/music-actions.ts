"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { createDispatcher, dispatchAvailability } from "@/lib/github";
import { getChannel } from "@/pipeline/channels";
import { createEpisode } from "@/pipeline/episodes";
import type { LyricLine } from "@/pipeline/music/lyrics";
import {
  clearImagePlan,
  confirmLyrics,
  reopenMusic,
  saveLyricLines,
  saveLyrics,
  saveMusicTrack,
  saveMusicUploadText,
  saveUploadedSceneImage,
  setAutoMake,
  updateImagePlanText,
} from "@/pipeline/music/track";
import { TransitionError } from "@/pipeline/status";
import { triggerStep } from "@/pipeline/trigger";

// 음악형 쇼츠(직접 만든 음원). 가사 맞추기는 Actions 안의 무료 오픈소스 + 끝에 제목·컨셉 짓기(Claude, $0.01 미만).

export type MusicEpisodeState = { error?: string };

/** 처음 이름. 가사 맞추기에서 Claude 가 가사를 보고 제목·컨셉을 짓는다. */
const PLACEHOLDER_TITLE = "새 음원";

/** 음악형 에피소드를 만들고 음원 올리기 화면으로 간다. 제목·컨셉·길이는 묻지 않는다(길이 = 음원 길이). */
export async function createMusicEpisodeAction(_prev: MusicEpisodeState, formData: FormData): Promise<MusicEpisodeState> {
  await requireSession();
  const channel = await getChannel(String(formData.get("channel") ?? ""));
  if (!channel || channel.route !== "music") return { error: "음악형 채널을 찾을 수 없습니다." };
  const { id } = await createEpisode({ topic: PLACEHOLDER_TITLE, outline: "", route: "music", channel: channel.slug });
  redirect(`/episodes/${id}?tab=audio`);
}

export type MusicActionState = { error?: string; saved?: boolean };

/** 브라우저가 Blob 에 올린 음원을 에피소드에 저장한다(주소는 이 에피소드 폴더의 것만 받는다). */
export async function saveMusicAudioAction(input: {
  episodeId: number;
  url: string;
  fileName: string;
  durationSeconds: number;
}): Promise<MusicActionState> {
  await requireSession();
  if (!Number.isInteger(input.episodeId) || input.episodeId <= 0) return { error: "잘못된 요청입니다." };
  try {
    await saveMusicTrack(input.episodeId, {
      audioUrl: String(input.url),
      fileName: String(input.fileName),
      durationSeconds: Number(input.durationSeconds),
    });
  } catch (error) {
    if (error instanceof RangeError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: true };
}

export type LyricsState = MusicActionState & { lyrics?: string };

/** 가사를 저장하고 가사 맞추기(align)를 시작한다. 실행할 수 없는 환경(프리뷰·로컬)이면 저장만 하고 이유를 보여 준다. */
export async function saveLyricsAction(_prev: LyricsState, formData: FormData): Promise<LyricsState> {
  await requireSession();
  const id = Number(formData.get("id"));
  const lyrics = String(formData.get("lyrics") ?? "");
  // "자동 만들기" 버튼이면 맞추기가 끝난 뒤 확정 → 이미지(크레딧) → 합성까지 이어서 한다. 버튼에 예상 비용을 보여 준다.
  const auto = formData.get("mode") === "auto";
  if (!Number.isInteger(id) || id <= 0) return { error: "잘못된 요청입니다." };
  try {
    await saveLyrics(id, lyrics);
    await setAutoMake(id, auto);
  } catch (error) {
    if (error instanceof RangeError) return { error: error.message, lyrics };
    throw error;
  }
  const availability = dispatchAvailability();
  if (!availability.ok) {
    refresh();
    return { error: `가사는 저장했지만 자동 맞추기는 시작하지 않았습니다. ${availability.reason}`, lyrics };
  }
  try {
    await triggerStep(id, "align", createDispatcher());
  } catch (error) {
    refresh();
    if (error instanceof TransitionError) return { error: error.message, lyrics };
    throw error;
  }
  refresh();
  return { saved: true };
}

/** 화면에서 고친 줄별 시각을 저장한다. */
export async function saveLyricLinesAction(input: { episodeId: number; lines: LyricLine[] }): Promise<MusicActionState> {
  await requireSession();
  if (!Number.isInteger(input.episodeId) || input.episodeId <= 0) return { error: "잘못된 요청입니다." };
  try {
    await saveLyricLines(input.episodeId, input.lines, { manual: true });
  } catch (error) {
    if (error instanceof RangeError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: true };
}

/** 폼의 id 와 저장 함수 하나로 끝나는 액션(RangeError 는 화면에 보여 준다). */
async function simple(formData: FormData, run: (id: number) => Promise<void>): Promise<MusicActionState> {
  await requireSession();
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) return { error: "잘못된 요청입니다." };
  try {
    await run(id);
  } catch (error) {
    if (error instanceof RangeError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: true };
}

/** 가사 확정 → 이미지 단계. */
export async function confirmLyricsAction(_prev: MusicActionState, formData: FormData): Promise<MusicActionState> {
  return simple(formData, confirmLyrics);
}

/** 음원·가사 다시 고치기 → 대기. */
export async function reopenMusicAction(_prev: MusicActionState, formData: FormData): Promise<MusicActionState> {
  return simple(formData, reopenMusic);
}

/** 이미지 구성 저장: 공통 스타일, 장면 프롬프트(prompt-<번호>), 다시 만들 장면(regenerate-<번호>). */
export async function saveImagePlanAction(_prev: MusicActionState, formData: FormData): Promise<MusicActionState> {
  const prompts: Record<number, string> = {};
  const regenerate: number[] = [];
  for (const [key, value] of formData.entries()) {
    const prompt = /^prompt-([1-9])$/.exec(key);
    if (prompt) prompts[Number(prompt[1])] = String(value);
    const again = /^regenerate-([1-9])$/.exec(key);
    if (again && value === "on") regenerate.push(Number(again[1]));
  }
  return simple(formData, (id) => updateImagePlanText(id, { style: String(formData.get("style") ?? ""), prompts, regenerate }));
}

/** 구성 다시 짜기. */
export async function clearImagePlanAction(_prev: MusicActionState, formData: FormData): Promise<MusicActionState> {
  return simple(formData, clearImagePlan);
}

/** 브라우저가 Blob 에 올린 장면 이미지를 그 장면에 쓴다. */
export async function saveSceneImageAction(input: {
  episodeId: number;
  sceneNo: number;
  url: string;
}): Promise<MusicActionState> {
  await requireSession();
  if (!Number.isInteger(input.episodeId) || input.episodeId <= 0 || !Number.isInteger(input.sceneNo)) {
    return { error: "잘못된 요청입니다." };
  }
  try {
    await saveUploadedSceneImage(input.episodeId, input.sceneNo, String(input.url));
  } catch (error) {
    if (error instanceof RangeError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: true };
}

/** 하박 유튜브 제목·설명·태그·합성 콘텐츠 표시 저장(업로드 전까지). */
export async function saveMusicUploadAction(_prev: MusicActionState, formData: FormData): Promise<MusicActionState> {
  await requireSession();
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id) || id <= 0) return { error: "잘못된 요청입니다." };
  try {
    await saveMusicUploadText(id, {
      title: String(formData.get("title") ?? ""),
      description: String(formData.get("description") ?? ""),
      tags: String(formData.get("tags") ?? ""),
      synthetic: formData.get("synthetic") === "on",
    });
  } catch (error) {
    if (error instanceof RangeError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: true };
}
