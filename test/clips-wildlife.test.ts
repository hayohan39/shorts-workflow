import { describe, expect, it, vi } from "vitest";
import { isCommercialUse } from "@/pipeline/clips/license";
import { isBirdItem, POOL_SOURCES } from "@/pipeline/clips/pool";
import { createAdapters } from "@/pipeline/clips/sources";
import { createArchiveAdapter } from "@/pipeline/clips/sources/archive";
import { isVideoUrl, videoSeconds } from "@/pipeline/clips/sources/video-file";
import { createEuropeanaAdapter, createGbifAdapter, createNpsAdapter } from "@/pipeline/clips/sources/wildlife";

const by = "https://creativecommons.org/licenses/by/4.0/";
const nc = "https://creativecommons.org/licenses/by-nc/4.0/";
const file = "https://www.fws.gov/media/heron.mp4";
const options = { limit: 20, page: 2, iconicTaxa: "Aves" };
const video = (version = 0) => {
  const buffer = Buffer.alloc(128);
  buffer.write("ftyp", 4);
  buffer.write("moov", 36);
  buffer.write("mvhd", 44);
  buffer[48] = version;
  buffer.writeUInt32BE(1000, version ? 68 : 60);
  buffer.writeUInt32BE(12500, version ? 76 : 64);
  return new Uint8Array(buffer);
};

describe("야생동물 영상", () => {
  it("키 없는 풀에서 Archive와 GBIF가 켜지고 NPS·Europeana는 대기한다", () => {
    const active = createAdapters({}).filter(a => POOL_SOURCES.includes(a.id) && a.availability().ok).map(a => a.id);
    expect(active).toEqual(expect.arrayContaining(["archive", "gbif"]));
    expect(active).not.toContain("nps");
    expect(active).not.toContain("europeana");
  });

  it("Archive는 다음 페이지를 요청하고 이미 본 ID와 중복을 상세 조회하지 않는다", async () => {
    const docs = ["old", "short", "short", "long", "changed", "unknown", "sa", "nc"].map(identifier => ({
      identifier, title: "heron", creator: "Kim",
      licenseurl: identifier === "sa" ? by.replace("/by/", "/by-sa/") : identifier === "nc" ? nc : by,
    }));
    const fetchImpl = vi.fn<typeof fetch>(async input => {
      const path = new URL(String(input)).pathname;
      if (path === "/advancedsearch.php") return Response.json({ response: { docs } });
      const long = { name: "long.mp4", format: "MPEG4", height: "2160", length: "600" };
      return Response.json({
        metadata: { licenseurl: path.endsWith("unknown") ? undefined : path.endsWith("changed") ? nc : by },
        files: path.endsWith("long") ? [long] : [long, { ...long, name: "short.mp4", height: "720", length: "18" }],
      });
    });
    const clips = await createArchiveAdapter().search("heron", { ...options, fetchImpl, known: new Set(["archive:old"]) });
    expect(new URL(String(fetchImpl.mock.calls[0][0])).searchParams.get("page")).toBe("2");
    expect(fetchImpl).toHaveBeenCalledTimes(5);
    expect(clips).toMatchObject([{ sourceId: "short", durationSec: 18, previewUrl: "https://archive.org/download/short/short.mp4" }]);
  });

  it("GBIF는 조류 동영상 개별 권리와 실제 재생 시간을 확인한다", async () => {
    const media = { type: "MovingImage", identifier: file, creator: "Kim", license: by };
    const record = { key: 81, class: "Aves", scientificName: "Ardea cinerea", license: by, media: [
      { ...media, license: nc }, { ...media, license: null }, { ...media, creator: null },
      { ...media, type: "StillImage" }, { ...media, identifier: "https://127.0.0.1/test.mp4" }, media, media,
    ] };
    const fetchImpl = vi.fn<typeof fetch>(async input => String(input) === file
      ? new Response(video())
      : Response.json({ results: [{ ...record, class: "Mammalia" }, record] }));
    const clips = await createGbifAdapter().search("heron", { ...options, fetchImpl });
    const params = new URL(String(fetchImpl.mock.calls[0][0])).searchParams;
    expect(Object.fromEntries(params)).toMatchObject({ taxonKey: "212", mediaType: "MovingImage", offset: "20" });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(clips).toMatchObject([{ title: "Ardea cinerea", durationSec: 12.5, license: { code: "cc-by" } }]);
    expect(isBirdItem(clips[0], "heron")).toBe(true);
    clips[0].license.raw.license = nc;
    expect(isCommercialUse(clips[0])).toBe(false);
  });

  it("NPS는 촬영자 이름만 있는 영상을 걸러내고 키를 헤더에만 담는다", async () => {
    const row = {
      id: "n1", title: "Heron", durationMs: 8100, credit: "NPS / Public Domain",
      versions: [360, 2160, 1080].map(heightPixels => ({
        heightPixels, widthPixels: 1920, fileType: "video/mp4", url: `https://www.nps.gov/${heightPixels}.mp4`,
      })),
    };
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({ data: [
      { ...row, credit: "NPS" }, { ...row, credit: "Not public domain" }, row,
    ] }));
    const clips = await createNpsAdapter({ NPS_API_KEY: "secret" }).search("heron", { ...options, fetchImpl });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(String(url)).not.toContain("secret");
    expect(new URL(String(url)).searchParams.get("start")).toBe("20");
    expect(init).toMatchObject({ redirect: "error", headers: { "X-Api-Key": "secret" } });
    expect(clips).toMatchObject([{ durationSec: 8.1, height: 1080, previewUrl: "https://www.nps.gov/360.mp4" }]);
    expect(isCommercialUse(clips[0])).toBe(true);
    clips[0].license.raw.credit = "NPS";
    expect(isCommercialUse(clips[0])).toBe(false);
  });

  it("Europeana는 권리가 섞인 항목을 건너뛰고 원본 요청에 키를 보내지 않는다", async () => {
    const item = { id: "/A/B", title: ["Heron"], type: "VIDEO", edmIsShownBy: [file], dcCreator: ["Kim"], rights: [by] };
    const fetchImpl = vi.fn<typeof fetch>(async input => String(input) === file
      ? new Response(video(1))
      : Response.json({ success: true, items: [{ ...item, id: "/X/Y", rights: [by, nc] }, item] }));
    const adapter = createEuropeanaAdapter({ EUROPEANA_API_KEY: "secret" });
    const clips = await adapter.search("heron", { ...options, fetchImpl });
    expect(clips).toMatchObject([{ sourceId: "/A/B", durationSec: 12.5 }]);
    expect(String(fetchImpl.mock.calls[0][0])).toContain("start=21");
    expect(fetchImpl.mock.calls[0][1]?.headers).toMatchObject({ "X-Api-Key": "secret" });
    expect(JSON.stringify(fetchImpl.mock.calls[1])).not.toContain("secret");
    await expect(adapter.search("x", { ...options, fetchImpl: async () => new Response("secret", { status: 403 }) }))
      .rejects.toThrow(/^Europeana 검색 실패 \(HTTP 403\)$/);
  });

  it("원본의 허용 주소·크기·헤더와 꼬리 영역 재시도를 검사한다", async () => {
    for (const url of ["http://www.fws.gov/x.mp4", "https://www.fws.gov.other.test/a.mp4", file + "?key=123", "file:///local.mp4"]) {
      expect(isVideoUrl(url)).toBe(false);
    }
    const head = new Uint8Array(512 * 1024);
    head.set(Buffer.from("ftyp"), 4);
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(head)).mockResolvedValueOnce(new Response(video(), { status: 206 }));
    expect(await videoSeconds(file, "gbif", { ...options, fetchImpl })).toBe(12.5);
    expect(fetchImpl.mock.calls[1][1]).toMatchObject({ headers: { range: "bytes=-524288" }, redirect: "error" });
    for (const response of [new Response("html"), new Response(video(), { headers: { "content-length": "999999999" } })]) {
      expect(await videoSeconds(file, "gbif", { ...options, fetchImpl: async () => response })).toBeNull();
    }
  });
});
