import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { probeMedia, runFfmpeg } from "@/pipeline/compose/ffmpeg";
import { fetchSource, USER_AGENT } from "@/pipeline/clips/http";
import { isCommercialUse } from "@/pipeline/clips/license";
import { readVideo, VIDEO_MAX_BYTES } from "./sources/video-file";
import { clipSegment, isSharpEnough } from "@/pipeline/clips/select";
import { listPicks } from "@/pipeline/clips/picks";
import { getCollection, listClips, saveAdoptedClip, type StoredClip } from "@/pipeline/clips/store";
import type { BlobPut } from "@/pipeline/providers/blob";

// [채택]: 선택된 클립 중 아직 Blob 에 없는 것을 mp4(H.264, 소리 없음)로 바꿔 Blob 에 올린다. 사진은 JPEG 로 바꿔 올린다.
// 상업적 이용이 되는 라이선스(isCommercialUse)가 아니면 받지 않는다.
// 소스 파일은 webm·ogv 등 형식이 제각각이고 핫링크가 금지된 곳(Pixabay)도 있어 우리 저장소로 옮긴다.
// ffmpeg 가 원본 주소에서 쓰는 구간(30초 초과는 15초, clipSegment)만 읽는다. 긴 원본을 통째로 받지 않는다.
// Wikimedia 는 한 파일에 짧은 요청을 여러 번 보내면(원격 구간 찾기) 429(요청 한도)를 자주 낸다(Actions 는 공유 IP).
// 그래서 Wikimedia 소재는 파일을 한 번에 받아(429 면 Retry-After 만큼 기다려 다시) 로컬에서 자른다. 크기는 MAX_DOWNLOAD_BYTES 까지.
// 원격 Ogg(.ogv) 처럼 입력 쪽에서 건너뛰기(-i 앞 -ss)가 실패하면 ffmpeg 가 오류 없이 빈 영상을 낸다(2026-12-12 Wikimedia
// 클립). 그때만 처음부터 읽어 내려가는 출력 쪽 건너뛰기(-i 뒤 -ss)로 한 번 더 만든다.
// Openverse(Flickr) 사진은 원본 주소가 사진 대신 "Rate limited - CIDR range blocked" 같은 글자를 줄 때가 있어(IP 대역 차단, 2026-12-22 #40·#41),
// 받아서 사진인지 보고 아니면 Openverse 가 전해 주는 같은 사진을 받는다.
// 원본 소리는 쓰지 않는다(합성 때 내레이션만 쓴다). 클립 하나가 실패해도 나머지는 저장하고, 끝에 실패한 것을 모아 알린다.
// 다시 채택하면 남은 것만 한다.
// 에피소드(clips 길)에서 찾은 수집은 그 에피소드가 장면에 고른 클립만 채택한다(나머지는 받지 않는다).

export interface ConvertSource {
  url: string;
  start: number;
  length: number;
}

export interface AdoptDeps {
  put: BlobPut;
  detect?: typeof import("./detect").detectBirds;
  /** 원본 구간 → mp4 변환. 테스트에서 바꿔 끼운다. */
  convert?: (source: ConvertSource, output: string) => Promise<void>;
  /** 원본 사진 → JPEG(긴 쪽 폭 최대 2160px). 테스트에서 바꿔 끼운다. */
  convertImage?: (url: string, output: string) => Promise<void>;
  progress?: (text: string) => Promise<void>;
  /** 원본을 파일로 한 번에 받는다(Wikimedia). 테스트에서 바꿔 끼운다. */
  download?: (url: string, file: string) => Promise<void>;
  /** Openverse 사진 받기. 테스트에서 바꿔 끼운다. */
  downloadOpenverse?: (clip: StoredClip, url: string, file: string) => Promise<void>;
  /** 내려받기 직전에 새 주소가 필요한 소재(Pixabay 사진)면 새 주소, 아니면 null(저장된 주소를 쓴다). */
  freshUrl?: (clip: StoredClip) => Promise<string | null>;
}

/** seek: "input" = 원본에서 바로 그 위치로 건너뛴다(빠름), "output" = 처음부터 읽으며 버린다(느리지만 어떤 형식이든 된다). */
/** 한 번에 받는 원본의 최대 크기. 이보다 크면 받지 않고 오류로 알린다(다른 클립을 고르게). */
export const MAX_DOWNLOAD_BYTES = VIDEO_MAX_BYTES;

/** 원본 파일을 한 번에 받는다. 429·503 은 fetchSource 가 Retry-After 만큼 기다려 다시 시도한다. */
export async function downloadSource(
  url: string,
  file: string,
  options: { fetchImpl?: typeof fetch; sleep?: (ms: number) => Promise<void> } = {},
): Promise<void> {
  const response = await fetchSource(url, { source: "wikimedia", headers: { accept: "*/*" }, ...options });
  if (!response.ok) throw new Error(`원본 내려받기 실패 (HTTP ${response.status})`);
  const size = Number(response.headers.get("content-length"));
  if (size > MAX_DOWNLOAD_BYTES) {
    throw new Error(
      `원본이 ${Math.round(size / 1024 / 1024)}MB 라 받지 않습니다(${MAX_DOWNLOAD_BYTES / 1024 / 1024}MB 까지). 다른 클립을 고르세요.`,
    );
  }
  const body = Buffer.from(await response.arrayBuffer());
  if (body.length > MAX_DOWNLOAD_BYTES) throw new Error("원본이 너무 커서 받지 않습니다. 다른 클립을 고르세요.");
  await writeFile(file, body);
}

export function buildConvertArgs(source: ConvertSource, output: string, seek: "input" | "output" = "input"): string[] {
  const remote = /^https?:\/\//.test(source.url);
  const range = [...(source.start > 0 ? ["-ss", String(source.start)] : []), "-t", String(source.length)];
  return [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    ...(remote ? ["-user_agent", USER_AGENT] : []),
    ...(seek === "input" ? range : []),
    "-i",
    source.url,
    ...(seek === "output" ? range : []),
    "-map",
    "0:v:0",
    "-an",
    // H.264 는 짝수 크기만 받는다.
    "-vf",
    "scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "20",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    output,
  ];
}

export function buildImageArgs(url: string, output: string): string[] {
  const remote = /^https?:\/\//.test(url);
  return [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    ...(remote ? ["-user_agent", USER_AGENT] : []),
    "-i",
    url,
    "-frames:v",
    "1",
    "-vf",
    "scale='min(2160,iw)':-2",
    "-q:v",
    "2",
    output,
  ];
}

async function imageWithFfmpeg(url: string, output: string): Promise<void> {
  await runFfmpeg(buildImageArgs(url, output), path.dirname(output));
  const info = await probeMedia(output);
  if (!info.width) throw new Error("변환한 사진이 비어 있습니다.");
  // 소스가 알려 준 크기와 실제 파일이 다를 수 있다. 작은 파일은 영상에서 뿌옇게 보이므로 쓰지 않는다.
  if (!isSharpEnough(info)) throw new Error(`받은 사진이 너무 작습니다(${info.width}×${info.height}). 다른 소재를 고르세요.`);
}

const isPhoto = (bytes: Buffer) => bytes.subarray(0, 3).toString("hex") === "ffd8ff" || bytes.subarray(1, 4).toString() === "PNG";

/** Openverse 사진을 받는다: Flickr 원본 주소 → 사진이 아니면 Openverse 가 전해 주는 원본 크기. */
export async function downloadOpenverse(
  clip: Pick<StoredClip, "sourceId">,
  url: string,
  file: string,
  options: { fetchImpl?: typeof fetch; sleep?: (ms: number) => Promise<void> } = {},
): Promise<void> {
  const proxied = `https://api.openverse.org/v1/images/${encodeURIComponent(clip.sourceId)}/thumb/?full_size=true&compressed=false`;
  const failures: string[] = [];
  for (const [label, address] of [["Flickr", url], ["Openverse", proxied]]) {
    try {
      // Openverse 는 accept: image/* 를 406 으로 거절한다.
      const response = await fetchSource(address, { source: "openverse", headers: { accept: "*/*" }, ...options });
      const bytes = Buffer.from(await response.arrayBuffer());
      if (response.ok && isPhoto(bytes)) return await writeFile(file, bytes);
      failures.push(`${label} HTTP ${response.status} ${response.headers.get("content-type") ?? ""}`.trim());
    } catch (error) {
      failures.push(`${label} ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  throw new Error(`사진을 받지 못했습니다(${failures.join(" / ")}).`);
}

export async function convertWithFfmpeg(source: ConvertSource, output: string): Promise<void> {
  const converted = async (seek: "input" | "output") => {
    await runFfmpeg(buildConvertArgs(source, output, seek), path.dirname(output));
    return (await probeMedia(output)).duration > 0;
  };
  if (await converted("input")) return;
  if (source.start > 0 && (await converted("output"))) return;
  throw new Error("변환한 영상이 비어 있습니다.");
}

const needsAdopt = (clip: StoredClip) =>
  Boolean(clip.downloadUrl) && (clip.media === "image" || clip.durationSec !== null) && !clip.blobUrl && isCommercialUse(clip);

/** 채택할 클립: 선택됐고, 받을 파일과 길이가 있고, 아직 Blob 에 없는 것. */
export function clipsToAdopt(clips: StoredClip[]): StoredClip[] {
  return clips.filter((clip) => clip.rank !== null && needsAdopt(clip));
}

/** 채택한 클립 수를 돌려준다. */
export async function adoptClips(collectionId: number, deps: AdoptDeps): Promise<number> {
  const convert = deps.convert ?? convertWithFfmpeg;
  const convertImage = deps.convertImage ?? imageWithFfmpeg;
  const download = deps.download ?? ((url: string, file: string) => downloadSource(url, file));
  const collection = await getCollection(collectionId);
  const pending = collection?.episodeId && collection.sceneNo === null
    ? (await listPicks(collection.episodeId)).filter((clip) => clip.collectionId === collectionId && needsAdopt(clip))
    : clipsToAdopt(await listClips(collectionId));
  const failures: string[] = [];
  const dir = await mkdtemp(path.join(os.tmpdir(), `clips-${collectionId}-`));
  try {
    for (const [index, clip] of pending.entries()) {
      await deps.progress?.(`${index + 1}/${pending.length} ${clip.title}`);
      const image = clip.media === "image";
      const output = path.join(dir, image ? `${clip.id}.jpg` : `${clip.id}.mp4`);
      try {
        const remote = (await deps.freshUrl?.(clip)) ?? clip.downloadUrl!;
        // Wikimedia 는 한 번에 받아 로컬에서 자른다(원격 구간 찾기의 잦은 요청이 429 를 낸다).
        let source = remote;
        if (clip.source === "wikimedia") {
          source = path.join(dir, `${clip.id}-source${path.extname(new URL(remote).pathname)}`);
          await download(remote, source);
        } else if (clip.source === "openverse") {
          source = path.join(dir, `${clip.id}-source.jpg`);
          await (deps.downloadOpenverse ?? downloadOpenverse)(clip, remote, source);
        } else if (clip.source === "gbif" || clip.source === "europeana" || clip.source === "nps") {
          const bytes = await readVideo(remote, clip.source, undefined);
          if (!bytes || bytes.toString("ascii", 4, 8) !== "ftyp") throw new Error("원본 MP4를 확인할 수 없습니다.");
          source = path.join(dir, `${clip.id}-source.mp4`);
          await writeFile(source, bytes);
        }
        if (image) await convertImage(source, output);
        else await convert({ url: source, ...clipSegment(clip.durationSec!) }, output);
        const file = await readFile(output);
        const { url } = image
          ? await deps.put(`clips/${collectionId}/${clip.id}.jpg`, file, "image/jpeg")
          : await deps.put(`clips/${collectionId}/${clip.id}.mp4`, file, "video/mp4");
        const focus = await deps.detect?.(output, clip.media);
        await saveAdoptedClip(clip.id, url, focus);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        failures.push(`${clip.rank ? `#${clip.rank} ` : ""}"${clip.title}" (${clip.pageUrl}) 채택 실패: ${reason}`);
      }
    }
    if (failures.length) throw new Error(failures.join("\n"));
    return pending.length;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
