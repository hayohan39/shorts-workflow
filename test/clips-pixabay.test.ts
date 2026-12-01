import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createPixabayAdapter, freshPixabayPhotoUrl, type PixabayResponse } from "@/pipeline/clips/sources/pixabay";
import { clipDisplayUrl, isTemporaryPixabayUrl } from "@/pipeline/clips/display";

const fixture = JSON.parse(
  readFileSync(path.join("test", "fixtures", "clips", "pixabay-videos.json"), "utf8"),
) as PixabayResponse;

const images = {
  total: 1,
  totalHits: 1,
  hits: [
    {
      id: 7,
      pageURL: "https://pixabay.com/photos/sparrow-7/",
      tags: "sparrow, bird, nature",
      previewURL: "https://cdn.pixabay.com/photo/7_150.jpg",
      webformatURL: "https://pixabay.com/get/7_640.jpg",
      largeImageURL: "https://pixabay.com/get/7_1280.jpg",
      imageWidth: 4000,
      imageHeight: 6000,
      user_id: 42,
      user: "birder",
    },
  ],
};

/** 영상 검색에는 body, 사진 검색에는 imageBody 를 돌려준다. */
function fakeFetch(body: unknown = fixture, imageBody: unknown = { total: 0, totalHits: 0, hits: [] }) {
  return vi.fn<typeof fetch>(async (input) => {
    const videos = String(input).startsWith("https://pixabay.com/api/videos/");
    return new Response(JSON.stringify(videos ? body : imageBody), { status: 200 });
  });
}

describe("Pixabay 어댑터", () => {
  it("키가 없으면 꺼지고 이유를 알려 준다", async () => {
    const adapter = createPixabayAdapter({});
    expect(adapter.availability()).toEqual({ ok: false, reason: expect.stringContaining("PIXABAY_API_KEY") });
    await expect(adapter.search("ocean", { limit: 20 })).rejects.toThrow("PIXABAY_API_KEY");
    expect(createPixabayAdapter({ PIXABAY_API_KEY: "k" }).availability()).toEqual({ ok: true });
  });

  it("검색어·개수·세이프서치로 요청한다", async () => {
    const fetchImpl = fakeFetch({ total: 0, totalHits: 0, hits: [] });
    await createPixabayAdapter({ PIXABAY_API_KEY: "secret" }).search("ocean waves", { limit: 500, fetchImpl });
    const url = new URL(String(fetchImpl.mock.calls[0][0]));
    expect(url.origin + url.pathname).toBe("https://pixabay.com/api/videos/");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      key: "secret",
      q: "ocean waves",
      safesearch: "true",
      per_page: "200",
    });
    const photos = new URL(String(fetchImpl.mock.calls[1][0]));
    expect(photos.origin + photos.pathname).toBe("https://pixabay.com/api/");
    expect(photos.searchParams.get("image_type")).toBe("photo");
  });

  it("응답을 후보로 바꾼다: 가장 큰 파일·가장 작은 미리보기·작성자·라이선스", async () => {
    const clips = await createPixabayAdapter({ PIXABAY_API_KEY: "k" }).search("flowers", { limit: 20, fetchImpl: fakeFetch() });
    expect(clips).toHaveLength(2);
    expect(clips[0]).toEqual({
      source: "pixabay",
      media: "video",
      sourceId: "125",
      keyword: "flowers",
      title: "flowers, yellow, blossom",
      pageUrl: "https://pixabay.com/videos/id-125/",
      thumbnailUrl: "https://cdn.pixabay.com/video/2015/08/08/125-135736646_large.jpg",
      previewUrl: "https://cdn.pixabay.com/video/2015/08/08/125-135736646_tiny.mp4",
      downloadUrl: "https://cdn.pixabay.com/video/2015/08/08/125-135736646_large.mp4",
      width: 1920,
      height: 1080,
      durationSec: 12,
      author: "Coverr-Free-Footage",
      authorUrl: "https://pixabay.com/users/Coverr-Free-Footage-1281706/",
      license: {
        code: "pixabay",
        name: "Pixabay Content License",
        url: "https://pixabay.com/service/license-summary/",
        raw: {
          license: "Pixabay Content License",
          pageURL: "https://pixabay.com/videos/id-125/",
          user: "Coverr-Free-Footage",
          user_id: 1281706,
        },
      },
    });
  });

  it("large 가 비어 있으면 다음 크기를 받고, 받을 파일이 없는 항목은 버린다", async () => {
    const clips = await createPixabayAdapter({ PIXABAY_API_KEY: "k" }).search("ocean", { limit: 20, fetchImpl: fakeFetch() });
    expect(clips[1]).toMatchObject({
      sourceId: "31377",
      downloadUrl: "https://cdn.pixabay.com/video/2020/01/05/31377-383991325_medium.mp4",
      width: 1080,
      height: 1920,
    });
    expect(clips.map((clip) => clip.sourceId)).not.toContain("99");
  });

  it("사진도 찾는다: 긴 변 1280px 파일을 받고, 크기는 원본 비율로 계산한다", async () => {
    const clips = await createPixabayAdapter({ PIXABAY_API_KEY: "k" }).search("sparrow", {
      limit: 20,
      fetchImpl: fakeFetch({ total: 0, totalHits: 0, hits: [] }, images),
    });
    expect(clips).toEqual([
      expect.objectContaining({
        media: "image",
        sourceId: "photo-7",
        downloadUrl: "https://pixabay.com/get/7_1280.jpg",
        // webformatURL(pixabay.com/get/…)은 곧 만료되어 고정 주소인 작은 미리보기를 쓴다
        previewUrl: "https://cdn.pixabay.com/photo/7_150.jpg",
        width: 853,
        height: 1280,
        durationSec: null,
        author: "birder",
        license: expect.objectContaining({ code: "pixabay" }),
      }),
    ]);
  });

  it("채택 직전: 사진 ID 로 새 큰 사진 주소를 받는다(없으면 이유와 함께 실패)", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      Response.json({ total: 1, totalHits: 1, hits: [{ id: 7, largeImageURL: "https://pixabay.com/get/fresh_1280.jpg" }] }),
    );
    expect(await freshPixabayPhotoUrl("photo-7", "k", fetchImpl)).toBe("https://pixabay.com/get/fresh_1280.jpg");
    expect(String(fetchImpl.mock.calls[0][0])).toContain("id=7");
    const empty = vi.fn<typeof fetch>(async () => Response.json({ total: 0, totalHits: 0, hits: [] }));
    await expect(freshPixabayPhotoUrl("photo-8", "k", empty)).rejects.toThrow("찾을 수 없습니다");
    await expect(freshPixabayPhotoUrl("31377", "k", empty)).rejects.toThrow("사진 ID 가 아닙니다");
  });

  it("화면: 채택한 것은 Blob, 만료되는 Pixabay 사진 주소는 고정 작은 미리보기로", () => {
    const old = {
      blobUrl: null,
      previewUrl: "https://pixabay.com/get/g1_640.jpg",
      thumbnailUrl: "https://cdn.pixabay.com/photo/a_150.jpg",
    };
    expect(isTemporaryPixabayUrl(old.previewUrl)).toBe(true);
    expect(clipDisplayUrl(old)).toBe(old.thumbnailUrl);
    expect(clipDisplayUrl({ ...old, blobUrl: "https://blob.example/c.jpg" })).toBe("https://blob.example/c.jpg");
    const wiki = { blobUrl: null, previewUrl: "https://thumb.wikimedia.org/x/1920px-a.jpg", thumbnailUrl: "t" };
    expect(clipDisplayUrl(wiki)).toBe(wiki.previewUrl);
  });

  it("실패 응답에 키를 드러내지 않는다", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response("[ERROR 400] Invalid or missing API key", { status: 400 }));
    const error = await createPixabayAdapter({ PIXABAY_API_KEY: "secret-key" })
      .search("ocean", { limit: 20, fetchImpl })
      .catch((e: Error) => e);
    expect(String(error)).toContain("HTTP 400");
    expect(String(error)).not.toContain("secret-key");
  });
});
