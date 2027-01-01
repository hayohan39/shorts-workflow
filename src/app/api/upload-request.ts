import { isLoggedIn } from "@/lib/auth";
import { signUpload } from "@/pipeline/providers/blob";

interface UploadRule {
  /** "audio/*" 처럼 묶어서 적을 수 있다 */
  contentTypes: string[];
  maxBytes: number;
}

/** 브라우저 업로드 주소 발급. 로그인한 사용자에게만, allow 가 허락한 경로·형식·크기로만 준다(안 되면 allow 가 이유를 던진다). */
export async function handleUploadRequest(request: Request, allow: (pathname: string) => Promise<UploadRule>): Promise<Response> {
  const fail = (error: string, status = 400) => Response.json({ error }, { status });
  if (!(await isLoggedIn())) return fail("로그인이 필요합니다. 다시 로그인하세요.", 401);
  const body = (await request.json().catch(() => null)) as { pathname?: unknown; contentType?: unknown; size?: unknown } | null;
  const { pathname, contentType, size } = body ?? {};
  if (typeof pathname !== "string" || typeof contentType !== "string" || !Number.isInteger(size) || Number(size) <= 0) return fail("잘못된 요청입니다.");
  try {
    const rule = await allow(pathname);
    if (!rule.contentTypes.some((type) => (type.endsWith("/*") ? contentType.startsWith(type.slice(0, -1)) : contentType === type))) return fail("올릴 수 없는 파일 형식입니다.");
    if (Number(size) > rule.maxBytes) return fail(`파일이 ${rule.maxBytes / 1024 / 1024}MB 를 넘습니다.`);
    return Response.json(await signUpload({ pathname, contentType, size: Number(size) }));
  } catch (error) {
    return fail(error instanceof Error ? error.message : "업로드를 준비하지 못했습니다.");
  }
}
