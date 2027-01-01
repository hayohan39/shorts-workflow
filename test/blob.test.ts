import { afterEach, describe, expect, it, vi } from "vitest";
import { checkStorage, createBlobPut, deleteBlobFolder, deleteBlobs, signUpload } from "@/pipeline/providers/blob";
import { isStoredUrl } from "@/pipeline/stored-url";

const env = { R2_ACCOUNT_ID: "acc", R2_ACCESS_KEY_ID: "key", R2_SECRET_ACCESS_KEY: "secret", R2_PUBLIC_URL: "https://pub-1.r2.dev/" };
const API = "https://acc.r2.cloudflarestorage.com/shorts-workflow";

/** 메모리 안의 가짜 R2. 주고받은 요청도 남긴다. */
function fakeR2(files: string[] = []) {
  const keys = new Set(files);
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (input: Request | string, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    requests.push(`${request.method} ${request.url}`);
    if (request.url.startsWith("https://pub-1.r2.dev/")) return new Response(null, { status: keys.has(url.pathname.slice(1)) ? 200 : 404 });
    expect(request.headers.get("authorization")).toContain("AWS4-HMAC-SHA256 Credential=key/");
    const key = url.pathname.replace(/^\/shorts-workflow\/?/, "");
    if (request.method === "GET") {
      const found = [...keys].filter((item) => item.startsWith(url.searchParams.get("prefix")!)).slice(0, 2);
      return new Response(`<ListBucketResult>${found.map((item) => `<Contents><Key>${item}</Key></Contents>`).join("")}</ListBucketResult>`);
    }
    if (request.method === "DELETE") keys.delete(key);
    else keys.add(key);
    return new Response(null, { status: request.method === "DELETE" ? 204 : 200 });
  });
  return { keys, requests };
}

afterEach(() => vi.unstubAllGlobals());

describe("파일 저장소(R2)", () => {
  it("올리면 짐작할 수 없는 이름의 공개 주소를 돌려준다", async () => {
    const { keys } = fakeR2();
    const { url } = await createBlobPut(env)("episodes/7/final.mp4", Buffer.from("x"), "video/mp4");
    expect(url).toMatch(/^https:\/\/pub-1\.r2\.dev\/episodes\/7\/final-[0-9a-f]{30}\.mp4$/);
    expect(keys.has(url.slice("https://pub-1.r2.dev/".length))).toBe(true);
  });

  it("설정이 없으면 빠진 이름을, 실패하면 R2 의 이유를 알린다", async () => {
    expect(() => createBlobPut({ ...env, R2_PUBLIC_URL: "", R2_ACCOUNT_ID: undefined })).toThrow("R2_ACCOUNT_ID, R2_PUBLIC_URL");
    vi.stubGlobal("fetch", async () => new Response("<Error><Code>AccessDenied</Code></Error>", { status: 403 }));
    await expect(createBlobPut(env)("a/b.txt", Buffer.from("x"), "text/plain")).rejects.toThrow("403 AccessDenied");
  });

  it("폴더는 빌 때까지 모두 지우고, 이상한 폴더 이름은 거절한다", async () => {
    const { keys } = fakeR2(["episodes/7/a.mp3", "episodes/7/b.jpg", "episodes/7/c.mp4", "episodes/71/a.mp3"]);
    expect(await deleteBlobFolder("episodes/7/", env)).toBe(3);
    expect([...keys]).toEqual(["episodes/71/a.mp3"]);
    for (const bad of ["episodes/7", "episodes/", "", "clips/../", "episodes/1/../2/"]) await expect(deleteBlobFolder(bad, env)).rejects.toThrow("올바르지 않습니다");
  });

  it("주소로 지울 때 예전 저장소의 파일은 건드리지 않는다", async () => {
    const { requests } = fakeR2(["episodes/8/a.mp3"]);
    await deleteBlobs(["https://pub-1.r2.dev/episodes/8/a.mp3", "https://x.public.blob.vercel-storage.com/episodes/8/b.mp3"], env);
    expect(requests).toEqual([`DELETE ${API}/episodes/8/a.mp3`]);
  });

  it("브라우저 업로드 주소는 형식과 크기까지 서명한다", async () => {
    const { uploadUrl, url } = await signUpload({ pathname: "music/3/song.mp3", contentType: "audio/mpeg", size: 10 }, env);
    const signed = new URL(uploadUrl);
    expect(signed.origin + signed.pathname).toBe(`${API}/${url.slice("https://pub-1.r2.dev/".length)}`);
    expect(signed.searchParams.get("X-Amz-SignedHeaders")).toBe("content-length;content-type;host");
    expect(signed.searchParams.get("X-Amz-Expires")).toBe("900");
  });

  it("만들기 전 점검: 필요한 파일이 열리지 않으면 무엇을 할지 알린다", async () => {
    fakeR2();
    await checkStorage([], env);
    await expect(checkStorage(["https://pub-1.r2.dev/channels/raccoon/character-a.png"], env)).rejects.toThrow("캐릭터 이미지를 다시 올리세요");
  });

  it("저장하는 주소는 우리 저장소의 정한 경로만 받는다", () => {
    vi.stubEnv("R2_PUBLIC_URL", env.R2_PUBLIC_URL);
    expect(isStoredUrl("https://pub-1.r2.dev/music/7/a.mp3", "/music/7/")).toBe(true);
    expect(isStoredUrl("https://pub-2.r2.dev/music/7/a.mp3", "/music/7/")).toBe(false);
    expect(isStoredUrl("https://pub-1.r2.dev/music/8/a.mp3", "/music/7/")).toBe(false);
    vi.unstubAllEnvs();
  });
});
