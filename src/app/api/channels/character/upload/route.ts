import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { isLoggedIn } from "@/lib/auth";
import { CHARACTER_IMAGE_MAX_BYTES, CHARACTER_IMAGE_TYPES, parseCharacterUploadPath } from "@/pipeline/character";
import { getChannel } from "@/pipeline/channels";

// 채널 대표 캐릭터 참고 이미지 업로드 토큰(Vercel Blob 클라이언트 업로드). 로그인한 사용자에게만, 있는 채널의 폴더로만 준다.
// 업로드가 끝나면 브라우저가 changeCharacterImageAction(add)으로 주소를 저장한다.

export async function POST(request: Request): Promise<Response> {
  if (!(await isLoggedIn())) return Response.json({ error: "로그인이 필요합니다." }, { status: 401 });
  let body: HandleUploadBody;
  try {
    body = (await request.json()) as HandleUploadBody;
  } catch {
    return Response.json({ error: "잘못된 요청입니다." }, { status: 400 });
  }
  if (body.type !== "blob.generate-client-token") return Response.json({ error: "잘못된 요청입니다." }, { status: 400 });
  try {
    const result = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        const slug = parseCharacterUploadPath(pathname);
        if (!slug || !(await getChannel(slug))) throw new Error("이 채널에는 캐릭터 이미지를 올릴 수 없습니다.");
        return {
          allowedContentTypes: CHARACTER_IMAGE_TYPES,
          maximumSizeInBytes: CHARACTER_IMAGE_MAX_BYTES,
          addRandomSuffix: true,
          validUntil: Date.now() + 15 * 60 * 1000,
        };
      },
    });
    return Response.json(result);
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "업로드를 준비하지 못했습니다." }, { status: 400 });
  }
}
