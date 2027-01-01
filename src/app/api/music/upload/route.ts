import { handleUploadRequest } from "@/app/api/upload-request";
import { getEpisode } from "@/pipeline/episodes";
import {
  AUDIO_CONTENT_TYPES,
  AUDIO_MAX_BYTES,
  canEditImages,
  canEditMusic,
  IMAGE_CONTENT_TYPES,
  IMAGE_MAX_BYTES,
  isSceneImagePath,
  parseMusicUploadPath,
} from "@/pipeline/music/rules";

// 음원·장면 이미지 업로드 주소. 음원을 바꿀 수 있는 음악형 에피소드의 폴더(music/<id>/)로만 준다.
// 업로드가 끝나면 브라우저가 saveMusicAudioAction 으로 주소를 저장한다.

export function POST(request: Request): Promise<Response> {
  return handleUploadRequest(request, async (pathname) => {
    const id = parseMusicUploadPath(pathname);
    const episode = id ? await getEpisode(id) : null;
    // 장면 이미지는 가사 확정 뒤(이미지 단계)에만, 음원은 그 전(대기)에만.
    const image = isSceneImagePath(pathname);
    if (!episode || !(image ? canEditImages(episode) : canEditMusic(episode))) throw new Error(`이 쇼츠에는 지금 ${image ? "이미지" : "음원"}을 올릴 수 없습니다.`);
    return image ? { contentTypes: IMAGE_CONTENT_TYPES, maxBytes: IMAGE_MAX_BYTES } : { contentTypes: AUDIO_CONTENT_TYPES, maxBytes: AUDIO_MAX_BYTES };
  });
}
