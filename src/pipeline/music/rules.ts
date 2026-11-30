import type { Episode } from "@/pipeline/episodes";
import { isBusy } from "@/pipeline/status";

// 음악형 에피소드의 음원 규칙(DB 를 모르는 순수 규칙이라 브라우저·서버가 같이 쓴다). 저장은 music/track.ts.

export const AUDIO_MAX_BYTES = 25 * 1024 * 1024;
export const AUDIO_CONTENT_TYPES = ["audio/*"];
/** 장면 이미지 직접 올리기 */
export const IMAGE_MAX_BYTES = 15 * 1024 * 1024;
export const IMAGE_CONTENT_TYPES = ["image/jpeg", "image/png", "image/webp"];

/** 장면 이미지 업로드 경로(music/<id>/scene-<번호>-…). 음원과 같은 폴더에 두고 파일 이름으로 가른다. */
export function sceneImageUploadPath(episodeId: number, sceneNo: number, fileName: string): string {
  // 파일 이름이 한글뿐이어도 scene-<번호>- 접두어가 남게, 정리한 이름 앞에 붙인다.
  const folder = `music/${episodeId}/`;
  return `${folder}scene-${sceneNo}-${musicUploadPath(episodeId, fileName).slice(folder.length)}`;
}

export function isSceneImagePath(pathname: string): boolean {
  return /^music\/[1-9][0-9]{0,9}\/scene-[1-9]-/.test(pathname);
}

/** 유튜브 업로드 문구 입력 한도(화면·서버 같이 씀). 설명은 해시태그 줄을 붙여도 5,000바이트 안에 들게 여유를 둔다. */
export const UPLOAD_TITLE_MAX = 100;
export const UPLOAD_DESCRIPTION_MAX = 1500;
export const UPLOAD_TAGS_MAX = 500;

/** 이보다 짧은 음원은 받지 않는다. */
export const MUSIC_MIN_SECONDS = 10;
/** 이보다 긴 음원은 받지 않는다. 음원 전체가 쇼츠가 되므로 유튜브 쇼츠 최대 길이(3분)에 맞춘다. */
export const MUSIC_MAX_SECONDS = 180;

/** 영상에 쓰는 구간: 음원 전체(쇼츠 길이 = 음원 길이, 2026-11-30 사용자 결정). */
export function musicSegment(track: { durationSeconds: number }): { start: number; end: number; seconds: number } {
  const seconds = Math.round(track.durationSeconds * 100) / 100;
  return { start: 0, end: seconds, seconds };
}

/** 음원을 바꾸거나 구간을 고를 수 있는가: 음악형이고, 아직 다음 단계로 넘기지 않았고, 도는 작업이 없을 때. */
export function canEditMusic(episode: Pick<Episode, "route" | "status" | "step" | "stepState">): boolean {
  if (episode.route !== "music" || isBusy(episode)) return false;
  // 가사 맞추기가 실패해도 음원·가사를 고쳐서 다시 할 수 있다.
  return episode.status === "queued" || (episode.status === "failed" && episode.step === "align");
}

/**
 * 이미지 장면을 고칠 수 있는가: 가사를 확정한 뒤(이미지 단계)·합성한 영상을 검토하는 중·이미지 만들기나 합성이 실패했을 때,
 * 도는 작업이 없을 때. 영상 검토 중에 이미지를 바꾸면 다시 합성한다.
 */
export function canEditImages(episode: Pick<Episode, "route" | "status" | "step" | "stepState">): boolean {
  if (episode.route !== "music" || isBusy(episode)) return false;
  return (
    episode.status === "approved" ||
    episode.status === "rendering" ||
    episode.status === "video_review" ||
    (episode.status === "failed" && (episode.step === "render" || episode.step === "compose"))
  );
}

/** 브라우저가 올릴 Blob 경로. 에피소드마다 폴더를 나누고 파일 이름은 영문·숫자만 남긴다(뒤에 임의 문자가 붙는다). */
export function musicUploadPath(episodeId: number, fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  const ext =
    dot > 0
      ? fileName
          .slice(dot + 1)
          .toLowerCase()
          .replace(/[^a-z0-9]/g, "")
          .slice(0, 5)
      : "";
  const base = (dot > 0 ? fileName.slice(0, dot) : fileName)
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `music/${episodeId}/${base || "track"}${ext ? `.${ext}` : ""}`;
}

/** 업로드 토큰을 받을 수 있는 경로인가: music/<id>/<파일> 하나만. 에피소드 번호를 돌려준다. */
export function parseMusicUploadPath(pathname: string): number | null {
  const match = /^music\/([1-9][0-9]{0,9})\/[A-Za-z0-9_-][A-Za-z0-9_.-]{0,59}$/.exec(pathname);
  return match ? Number(match[1]) : null;
}

/** 이 에피소드 폴더에 올라간 우리 Blob 스토어(공개)의 주소인가. 다른 곳의 주소를 저장하지 않게 한다. */
export function isMusicBlobUrl(url: string, episodeId: number): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return (
    parsed.protocol === "https:" &&
    parsed.hostname.endsWith(".public.blob.vercel-storage.com") &&
    parsed.pathname.startsWith(`/music/${episodeId}/`) &&
    !parsed.search &&
    !parsed.hash
  );
}
