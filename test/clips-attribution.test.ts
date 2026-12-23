import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { probeMedia, runFfmpeg } from "@/pipeline/compose/ffmpeg";
import { buildConvertArgs, clipsToAdopt, convertWithFfmpeg, downloadSource, MAX_DOWNLOAD_BYTES } from "@/pipeline/clips/adopt";
import { attributionText, buildManifest, hasShareAlike, selectedClips } from "@/pipeline/clips/attribution";
import type { ClipCollection, StoredClip } from "@/pipeline/clips/store";
import { clip } from "./helpers/clips";

function stored(overrides: Partial<StoredClip> = {}): StoredClip {
  return {
    ...clip(),
    id: 1,
    collectionId: 7,
    rank: 1,
    score: 3,
    fetchedAt: new Date("2026-10-16T00:00:00Z"),
    blobUrl: null,
    adoptedAt: null,
    ...overrides,
  };
}

const ccBySa = {
  code: "cc-by-sa" as const,
  name: "CC BY-SA 4.0",
  url: "https://creativecommons.org/licenses/by-sa/4.0/",
  raw: {},
};

describe("출처 표기", () => {
  it("주어진 순서대로 저작자·소스·라이선스·링크를 적는다(선택된 클립만 고르는 건 selectedClips)", () => {
    const text = attributionText(selectedClips([
      stored({ title: "ocean waves", author: "kim", pageUrl: "https://pixabay.com/videos/id-1/" }),
      stored({ id: 2, rank: 2, source: "wikimedia", title: "Sea.webm", author: null, license: ccBySa, pageUrl: "https://w/2" }),
      stored({ id: 3, rank: null, title: "교체 후보" }),
    ]));
    expect(text).toBe(
      [
        "영상 출처 (자르고 길이·크기를 바꿔 사용)",
        '- "ocean waves" / kim / Pixabay / Pixabay Content License / https://pixabay.com/videos/id-1/',
        '- "Sea.webm" / Wikimedia Commons / CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/) / https://w/2',
      ].join("\n"),
    );
    expect(attributionText([])).toBe("");
  });

  it("CC BY-SA 가 섞였는지 표시한다", () => {
    expect(hasShareAlike([stored()])).toBe(false);
    expect(hasShareAlike([stored(), stored({ license: ccBySa })])).toBe(true);
  });

  it("manifest 에 수집 정보·라이선스 스냅샷·파일 주소를 담는다", () => {
    const collection = {
      id: 7,
      topic: "겨울 바다",
      keywords: ["ocean"],
      finishedAt: new Date("2026-10-16T01:00:00Z"),
      totalSeconds: 10,
    } as ClipCollection;
    const manifest = buildManifest(collection, [
      stored({ blobUrl: "https://blob/1.mp4", license: { ...ccBySa, raw: { LicenseShortName: "CC BY-SA 4.0" } } }),
      stored({ id: 2, rank: null }),
    ]);
    expect(manifest).toMatchObject({
      collectionId: 7,
      topic: "겨울 바다",
      collectedAt: "2026-10-16T01:00:00.000Z",
      shareAlike: true,
      clips: [{ rank: 1, file: "https://blob/1.mp4", license: { code: "cc-by-sa", raw: { LicenseShortName: "CC BY-SA 4.0" } } }],
    });
    expect(manifest.clips).toHaveLength(1);
    expect(manifest.attribution).toContain("CC BY-SA 4.0");
  });
});

describe("채택 대상·변환", () => {
  it("선택됐고 받을 파일이 있고 아직 저장하지 않은 클립만", () => {
    const clips = [
      stored({ id: 1 }),
      stored({ id: 2, blobUrl: "https://blob/2.mp4" }),
      stored({ id: 3, rank: null }),
      stored({ id: 4, downloadUrl: null }),
    ];
    expect(clipsToAdopt(clips).map((c) => c.id)).toEqual([1]);
  });

  it("원본 주소에서 쓰는 구간만 읽어 소리 없는 짝수 크기 H.264 mp4 로 바꾼다", () => {
    const args = buildConvertArgs({ url: "https://cdn.test/a.webm", start: 49.8, length: 15 }, "out.mp4");
    expect(args).toEqual(expect.arrayContaining(["-an", "libx264", "yuv420p", "+faststart", "-user_agent"]));
    expect(args.join(" ")).toContain("-ss 49.8 -t 15 -i https://cdn.test/a.webm");
    expect(args.at(-1)).toBe("out.mp4");
    expect(buildConvertArgs({ url: "in.mkv", start: 0, length: 5 }, "o.mp4")).not.toContain("-ss");
    // 입력 쪽 건너뛰기가 안 되는 원본(원격 Ogg)은 -i 뒤에서 건너뛴다
    expect(buildConvertArgs({ url: "https://cdn.test/a.ogv", start: 20, length: 15 }, "o.mp4", "output").join(" ")).toContain(
      "-i https://cdn.test/a.ogv -ss 20 -t 15",
    );
  });
});

describe("Wikimedia 원본 한 번에 받기", () => {
  it("429 면 Retry-After 만큼 기다렸다 다시 받고, 너무 큰 파일·실패 응답은 오류로", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "clips-download-"));
    try {
      const waits: number[] = [];
      const replies = [
        new Response("slow down", { status: 429, headers: { "retry-after": "7" } }),
        new Response("ogv-bytes", { status: 200, headers: { "content-length": "9" } }),
      ];
      const fetchImpl = (async () => replies.shift()!) as unknown as typeof fetch;
      const file = path.join(dir, "a.ogv");
      await downloadSource("https://upload.wikimedia.org/a.ogv", file, { fetchImpl, sleep: async (ms) => void waits.push(ms) });
      expect(waits).toEqual([7000]);
      expect(await readFile(file, "utf8")).toBe("ogv-bytes");

      const big = (async () =>
        new Response("x", { headers: { "content-length": String(MAX_DOWNLOAD_BYTES + 1) } })) as unknown as typeof fetch;
      await expect(downloadSource("https://upload.wikimedia.org/b.ogv", file, { fetchImpl: big })).rejects.toThrow("다른 클립을 고르세요");
      const missing = (async () => new Response("no", { status: 404 })) as unknown as typeof fetch;
      await expect(downloadSource("https://upload.wikimedia.org/c.ogv", file, { fetchImpl: missing })).rejects.toThrow("HTTP 404");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

const hasFfmpeg = (() => {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!hasFfmpeg)("채택 변환 (실제 ffmpeg)", () => {
  it("홀수 크기·소리 있는 mkv 를 짝수 크기·소리 없는 mp4 로 바꾼다", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "clips-convert-"));
    try {
      const input = path.join(dir, "in.mkv");
      execFileSync("ffmpeg", [
        ...["-hide_banner", "-loglevel", "error", "-y"],
        ...["-f", "lavfi", "-i", "testsrc=size=361x641:rate=24:duration=1"],
        ...["-f", "lavfi", "-i", "sine=f=440:d=1"],
        ...["-c:v", "mpeg4", "-c:a", "aac", "-shortest", input],
      ]);
      const output = path.join(dir, "out.mp4");
      await runFfmpeg(buildConvertArgs({ url: input, start: 0, length: 1 }, output), dir);
      const info = await probeMedia(output);
      expect(info).toMatchObject({ width: 360, height: 640, hasAudio: false });
      expect(info.duration).toBeCloseTo(1, 0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("원격 Ogg 에서 건너뛰기가 실패해 비면, 처음부터 읽어 그 구간을 다시 만든다", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "clips-ogv-"));
    // 구간 요청(Range)을 받지 않는 서버: 입력 쪽 건너뛰기가 실패해 빈 영상이 나오던 상황을 그대로 만든다.
    const server = createServer(async (_req, res) => res.end(await readFile(path.join(dir, "in.ogv"))));
    try {
      execFileSync("ffmpeg", [
        ...["-hide_banner", "-loglevel", "error", "-y"],
        ...["-f", "lavfi", "-i", "testsrc=size=320x180:rate=25:duration=12"],
        ...["-c:v", "libtheora", path.join(dir, "in.ogv")],
      ]);
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const { port } = server.address() as AddressInfo;
      const output = path.join(dir, "out.mp4");
      await convertWithFfmpeg({ url: `http://127.0.0.1:${port}/in.ogv`, start: 5, length: 3 }, output);
      expect((await probeMedia(output)).duration).toBeCloseTo(3, 0);
    } finally {
      server.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
