import { randomBytes } from "node:crypto";
import { AwsClient, AwsV4Signer } from "aws4fetch";

// 생성물 저장소(Cloudflare R2, 공개 버킷. 코드의 "Blob" 은 이 저장소의 파일을 뜻한다). 생성 서비스가 주는 주소는 임시라서 받자마자 옮겨 둔다.
// S3 호환 API 를 쓴다. 키 만들기: docs/apis.md "파일 저장소(R2) 만들기". Actions 는 GitHub Secrets, 대시보드는 Vercel 환경변수에서 읽는다.
// 2026-12-31 까지는 Vercel Blob 을 썼다. 그때 만든 파일 주소는 DB 에 그대로 남아 있다.

const BUCKET = "shorts-workflow";
const ENV_NAMES = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_PUBLIC_URL"] as const;
/** 브라우저가 이 시간 안에 올리기 시작해야 한다. */
const UPLOAD_SECONDS = 15 * 60;

export type BlobPut = (pathname: string, body: Buffer, contentType: string) => Promise<{ url: string }>;

type Env = Record<string, string | undefined>;

interface Store {
  accessKeyId: string;
  secretAccessKey: string;
  /** S3 API 의 버킷 주소 */
  api: string;
  /** 누구나 열 수 있는 주소(https://pub-….r2.dev 또는 연결한 도메인) */
  publicUrl: string;
}

function readStore(env: Env): Store {
  const missing = ENV_NAMES.filter((name) => !env[name]);
  if (missing.length) throw new Error(`파일 저장소(R2) 설정이 없습니다: ${missing.join(", ")}. docs/apis.md 를 보고 GitHub Secrets 와 Vercel 환경변수에 등록하세요.`);
  return {
    accessKeyId: env.R2_ACCESS_KEY_ID!,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY!,
    api: `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${BUCKET}`,
    publicUrl: env.R2_PUBLIC_URL!.replace(/\/+$/, ""),
  };
}

const credentials = (store: Store) => ({ accessKeyId: store.accessKeyId, secretAccessKey: store.secretAccessKey, service: "s3", region: "auto" });

async function send(store: Store, method: string, url: string, init: { body?: Buffer; contentType?: string } = {}): Promise<Response> {
  const response = await new AwsClient(credentials(store)).fetch(url, {
    method,
    body: init.body ? new Uint8Array(init.body) : undefined,
    headers: init.contentType ? { "content-type": init.contentType } : undefined,
  });
  if (response.ok) return response;
  const code = /<Code>([^<]+)<\/Code>/.exec(await response.text())?.[1];
  throw new Error(`파일 저장소(R2) 오류 ${response.status}${code ? ` ${code}` : ""}`);
}

/** 주소를 짐작할 수 없고 같은 이름을 다시 올려도 덮어쓰지 않게, 확장자 앞에 임의 문자를 넣는다. */
function withSuffix(pathname: string): string {
  const dot = pathname.lastIndexOf(".");
  const at = dot > pathname.lastIndexOf("/") ? dot : pathname.length;
  return `${pathname.slice(0, at)}-${randomBytes(15).toString("hex")}${pathname.slice(at)}`;
}

export function createBlobPut(env: Env = process.env): BlobPut {
  const store = readStore(env);
  return async (pathname, body, contentType) => {
    const key = withSuffix(pathname);
    await send(store, "PUT", `${store.api}/${key}`, { body, contentType });
    return { url: `${store.publicUrl}/${key}` };
  };
}

/** 주소의 파일을 내려받아 저장소에 올린다. */
export async function copyToBlob(
  sourceUrl: string,
  pathname: string,
  options: { put: BlobPut; fetchImpl?: typeof fetch; headers?: Record<string, string> },
): Promise<{ url: string }> {
  const response = await (options.fetchImpl ?? fetch)(sourceUrl, { headers: options.headers });
  if (!response.ok) throw new Error(`생성 파일을 내려받지 못했습니다(${response.status}).`);
  const body = Buffer.from(await response.arrayBuffer());
  const contentType = response.headers.get("content-type")?.split(";")[0] || "application/octet-stream";
  return options.put(pathname, body, contentType);
}

/** 브라우저가 서버를 거치지 않고 바로 올릴 주소(서버 함수의 요청 크기 한도 4.5MB 를 피한다). 형식과 크기를 서명에 넣어 다른 파일은 올릴 수 없다. */
export async function signUpload(
  file: { pathname: string; contentType: string; size: number },
  env: Env = process.env,
): Promise<{ uploadUrl: string; url: string }> {
  const store = readStore(env);
  const key = withSuffix(file.pathname);
  const signed = await new AwsV4Signer({
    ...credentials(store),
    method: "PUT",
    url: `${store.api}/${key}?X-Amz-Expires=${UPLOAD_SECONDS}`,
    headers: { "content-type": file.contentType, "content-length": String(file.size) },
    signQuery: true,
    allHeaders: true,
  }).sign();
  return { uploadUrl: signed.url.toString(), url: `${store.publicUrl}/${key}` };
}

/** 우리 저장소의 파일만 지운다(예전 Vercel Blob 주소는 건너뛴다). */
export async function deleteBlobs(urls: string[], env: Env = process.env): Promise<void> {
  const store = readStore(env);
  const keys = urls.filter((url) => url.startsWith(`${store.publicUrl}/`)).map((url) => url.slice(store.publicUrl.length + 1));
  await Promise.all(keys.map((key) => send(store, "DELETE", `${store.api}/${key}`)));
}

/** 폴더(접두어, "episodes/12/" 처럼 / 로 끝남) 아래 파일을 모두 지운다. 지운 개수를 돌려준다. */
export async function deleteBlobFolder(prefix: string, env: Env = process.env): Promise<number> {
  if (!/^[a-z]+\/[0-9]+\/$/.test(prefix)) throw new Error(`지울 폴더 이름이 올바르지 않습니다: ${prefix}`);
  const store = readStore(env);
  let count = 0;
  // 지운 파일은 다음 목록에 나오지 않으므로 빌 때까지 첫 쪽만 읽는다. 파일 이름은 우리가 정한 영문·숫자라 XML 을 풀 것이 없다.
  for (;;) {
    const list = await (await send(store, "GET", `${store.api}?list-type=2&max-keys=100&prefix=${encodeURIComponent(prefix)}`)).text();
    const keys = [...list.matchAll(/<Key>([^<]+)<\/Key>/g)].map((match) => match[1]);
    if (!keys.length) return count;
    await Promise.all(keys.map((key) => send(store, "DELETE", `${store.api}/${key}`)));
    count += keys.length;
  }
}

/** 돈을 쓰기 전에 저장소에 쓸 수 있고, 만들 때 필요한 파일이 열리는지 본다. */
export async function checkStorage(needed: string[], env: Env = process.env): Promise<void> {
  const store = readStore(env);
  await send(store, "PUT", `${store.api}/health/check.txt`, { body: Buffer.from("ok"), contentType: "text/plain" });
  for (const url of [`${store.publicUrl}/health/check.txt`, ...needed]) {
    const response = await fetch(url, { method: "HEAD" });
    if (!response.ok) throw new Error(`저장한 파일을 열 수 없습니다(${response.status}): ${url}${needed.includes(url) ? "\n채널 설정에서 캐릭터 이미지를 다시 올리세요." : ""}`);
  }
}
