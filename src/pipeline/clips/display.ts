import type { StoredClip } from "@/pipeline/clips/store";

// 화면에 보여 줄 소재 주소(DB 를 모르는 순수 규칙). 채택한 것은 우리 Blob, 아니면 소스의 미리보기.
// Pixabay 사진의 pixabay.com/get/… 주소는 잠시만 쓸 수 있어(하루가 안 돼 400) 고정 주소인 작은 미리보기로 바꾼다.

export function isTemporaryPixabayUrl(url: string | null): boolean {
  return Boolean(url && /^https:\/\/pixabay\.com\/get\//.test(url));
}

export function clipDisplayUrl(clip: Pick<StoredClip, "blobUrl" | "previewUrl" | "thumbnailUrl">): string | null {
  if (clip.blobUrl) return clip.blobUrl;
  return isTemporaryPixabayUrl(clip.previewUrl) ? clip.thumbnailUrl : clip.previewUrl;
}
