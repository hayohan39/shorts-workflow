import { handleUploadRequest } from "@/app/api/upload-request";
import { CHARACTER_IMAGE_MAX_BYTES, CHARACTER_IMAGE_TYPES, parseCharacterUploadPath } from "@/pipeline/character";
import { getChannel } from "@/pipeline/channels";

// 채널 대표 캐릭터 참고 이미지 업로드 주소. 있는 채널의 폴더로만 준다.
// 업로드가 끝나면 브라우저가 changeCharacterImageAction(add)으로 주소를 저장한다.

export function POST(request: Request): Promise<Response> {
  return handleUploadRequest(request, async (pathname) => {
    const slug = parseCharacterUploadPath(pathname);
    if (!slug || !(await getChannel(slug))) throw new Error("이 채널에는 캐릭터 이미지를 올릴 수 없습니다.");
    return { contentTypes: CHARACTER_IMAGE_TYPES, maxBytes: CHARACTER_IMAGE_MAX_BYTES };
  });
}
