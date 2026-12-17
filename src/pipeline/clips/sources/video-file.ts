import { fetchSource } from "../http";
import type { ClipSourceId, SearchOptions } from "../types";

// GBIF와 Europeana의 identifier는 외부 기여자가 지정할 수 있다. 신뢰하는 배포처의
// 고정 HTTPS 원본만 읽고, API 키·쿠키를 보내거나 리디렉션을 따라가지 않는다.
const VIDEO_HOSTS = new Set([
  "www.nps.gov", "www.fws.gov", "digitalmedia.fws.gov", "upload.wikimedia.org", "archive.org",
  "media.gbif.org", "media.europeana.eu", "media.eol.org", "www.vliz.be", "images.wur.nl",
  "www.europeanfilmgateway.eu", "openbeelden.nl", "www.openbeelden.nl", "media.openbeelden.nl",
  "zenodo.org", "www.biodiversitylibrary.org", "www.naturalis.nl", "medialib.naturalis.nl",
]);

export function isVideoUrl(value: string): boolean {
  if (!URL.canParse(value) || value.length > 1500) return false;
  const url = new URL(value);
  return url.protocol === "https:" && VIDEO_HOSTS.has(url.hostname) && !url.port && !url.search &&
    !url.username && !url.password && !url.hash && /\.mp4$/i.test(url.pathname);
}

const HEADER_BYTES = 512 * 1024;
export const VIDEO_MAX_BYTES = 300 * 1024 * 1024;

export async function readVideo(
  url: string, source: ClipSourceId, fetchImpl: typeof fetch | undefined, range?: string,
): Promise<Buffer | null> {
  if (!isVideoUrl(url)) return null;
  const response = await fetchSource(url, {
    source, fetchImpl, redirect: "error", timeoutMs: range ? 8000 : 90_000,
    headers: { accept: "video/mp4", ...(range && { range }) },
  });
  const size = Number(response.headers.get("content-range")?.split("/")[1] ?? response.headers.get("content-length"));
  if (!response.ok || (!range && response.status !== 200) || !response.body || size > VIDEO_MAX_BYTES || (range?.startsWith("bytes=-") && response.status !== 206)) {
    await response.body?.cancel();
    return null;
  }
  const limit = range ? HEADER_BYTES : VIDEO_MAX_BYTES;
  const chunks: Buffer[] = [];
  let bytes = 0;
  const reader = response.body.getReader();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!range && bytes + value.length > limit) return null;
      chunks.push(Buffer.from(value.subarray(0, limit - bytes)));
      bytes += value.length;
      if (range && bytes >= limit) break;
    }
  } finally {
    await reader.cancel();
  }
  return Buffer.concat(chunks);
}

// MP4의 movie header(mvhd)에는 버전에 따라 32비트 또는 64비트 duration이 있다.
// 길이를 추정해 저장하지 않는다. 헤더가 크거나 분할 영상 등으로 확인할 수 없으면 제외한다.
function movieSeconds(buffer: Buffer): number | null {
  const moov = buffer.indexOf("moov");
  if (moov < 4) return null;
  const offset = buffer.indexOf("mvhd", moov + 8);
  if (offset < 0 || offset + 36 > buffer.length) return null;
  const version = buffer[offset + 4];
  if (version !== 0 && version !== 1) return null;
  const scale = offset + (version ? 24 : 16);
  const ticks = version ? Number(buffer.readBigUInt64BE(scale + 4)) : buffer.readUInt32BE(scale + 4);
  const seconds = ticks / buffer.readUInt32BE(scale);
  return seconds > 0 && seconds < 86400 ? Math.round(seconds * 10) / 10 : null;
}

export async function videoSeconds(url: string, source: ClipSourceId, options: SearchOptions): Promise<number | null> {
  const first = await readVideo(url, source, options.fetchImpl, `bytes=0-${HEADER_BYTES - 1}`);
  if (!first || first.toString("ascii", 4, 8) !== "ftyp") return null;
  const seconds = movieSeconds(first);
  if (seconds || first.length < HEADER_BYTES) return seconds;
  const tail = await readVideo(url, source, options.fetchImpl, `bytes=-${HEADER_BYTES}`);
  return tail && movieSeconds(tail);
}
