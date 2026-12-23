import { readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { downloadOpenverse } from "@/pipeline/clips/adopt";
import { capZoom } from "@/pipeline/clips/focus";
import { isCollectable, isCommercialUse } from "@/pipeline/clips/license";
import { subjectWords } from "@/pipeline/clips/pool";
import { isSelectable, isSharpEnough, selectClips } from "@/pipeline/clips/select";
import { toCandidate } from "@/pipeline/clips/sources/inaturalist";
import { canSwapScenes } from "@/pipeline/clips/swap";
import { scenesChanged } from "@/pipeline/composed";
import type { ClipCandidate } from "@/pipeline/clips/types";
import { clip } from "./helpers/clips";
import { createMigratedSchema, testDatabaseUrl } from "./helpers/db";
import { validSubmission } from "./helpers/script";

const photo = (overrides: Partial<ClipCandidate> = {}) =>
  clip({ media: "image", durationSec: null, width: 1600, height: 1200, keyword: "king penguin", title: "King Penguin", ...overrides });
const shareAlike = { code: "cc-by-sa" as const, name: "CC BY-SA 4.0", url: "https://creativecommons.org/licenses/by-sa/4.0/", raw: {} };

describe("흐릿한 사진 거르기", () => {
  it("화면에 맞출 때 1.3배 넘게 늘려야 하는 사진은 쓰지 않는다", () => {
    expect(isSharpEnough({ width: 1280, height: 853 })).toBe(true);
    expect(isSharpEnough({ width: 1024, height: 683 })).toBe(true);
    expect(isSharpEnough({ width: 683, height: 1024 })).toBe(false);
    expect(isSharpEnough({ width: 75, height: 76 })).toBe(false); // #33 네 번째 장면
    expect(isSharpEnough({ width: null, height: null })).toBe(false);
    expect(isSelectable(photo({ width: 700, height: 700 }))).toBe(false);
  });

  it("작은 원본은 자동 구도로 1.5배 넘게 확대하지 않는다", () => {
    const focus = { width: 0.56, height: 0.8, points: [{ x: 0.5, y: 0.5 }] };
    expect(capZoom(focus, { width: 2048, height: 1366 }).width).toBe(0.56);
    expect(capZoom(focus, { width: 1024, height: 683 }).width).toBeCloseTo(720 / 1024);
    expect(capZoom(focus, { width: 700, height: 500 }).width).toBe(1);
    expect(capZoom(focus, { width: 900, height: 1700 }).width).toBe(0.56); // 세로로 넉넉하다
  });

  it("iNaturalist: 확장자가 빈 주소도 75px 썸네일이 아니라 원본을 받는다", () => {
    const found = toCandidate(
      {
        id: 1,
        uri: "https://www.inaturalist.org/observations/1",
        taxon: { name: "Megadyptes antipodes" },
        photos: [
          {
            id: 1199914,
            license_code: "cc-by",
            url: "https://inaturalist-open-data.s3.amazonaws.com/photos/1199914/square.",
            attribution: "",
            original_dimensions: { width: 2048, height: 1395 },
          },
        ],
      },
      "yellow-eyed penguin",
    );
    expect(found?.downloadUrl).toBe("https://inaturalist-open-data.s3.amazonaws.com/photos/1199914/original.");
    expect(found?.previewUrl).toBe("https://inaturalist-open-data.s3.amazonaws.com/photos/1199914/medium.");
  });
});

describe("새로 모으는 소재", () => {
  it("CC BY-SA 는 상업적 이용은 되지만 새로 모으지 않는다", () => {
    const sa = photo({ license: shareAlike });
    expect(isCommercialUse(sa)).toBe(true);
    expect(isCollectable(sa)).toBe(false);
    expect(isCollectable(photo())).toBe(true);
  });

  it("같은 종류를 찾을 낱말만 남긴다", () => {
    expect(subjectWords("Yellow-eyed Penguin (feeding) bird 새")).toEqual(["yellow-eyed", "penguin"]);
  });

  it("Openverse: Flickr 응답이 사진이 아니면 Openverse 가 전해 주는 사진을 받는다", async () => {
    const jpeg = Buffer.from("ffd8ffe000104a46", "hex");
    const file = path.join(os.tmpdir(), `openverse-${process.pid}.jpg`);
    const fetchImpl = vi.fn<typeof fetch>(async (url) =>
      String(url).includes("staticflickr") ? new Response("<html>", { headers: { "content-type": "text/html" } }) : new Response(jpeg),
    );
    await downloadOpenverse({ sourceId: "abc" }, "https://live.staticflickr.com/1/2_b.jpg", file, { fetchImpl });
    expect(await readFile(file)).toEqual(jpeg);
    expect(String(fetchImpl.mock.calls[1][0])).toContain("/v1/images/abc/thumb/?full_size=true");
    const broken = vi.fn<typeof fetch>(async () => new Response("no", { status: 404 }));
    await expect(downloadOpenverse({ sourceId: "abc" }, "https://live.staticflickr.com/1/2_b.jpg", file, { fetchImpl: broken })).rejects.toThrow(
      /Flickr HTTP 404.*Openverse HTTP 404/,
    );
  });
});

describe("장면을 바꿀 수 있는 때", () => {
  const at = (status: "queued" | "script_review" | "approved" | "video_review" | "ready", step: "voice" | "compose" | null = null) => ({
    route: "clips" as const,
    status,
    step,
    stepState: step ? ("running" as const) : null,
  });
  it("대본 검토부터 영상 승인 전까지. 내레이션을 만드는 동안에도 된다", () => {
    for (const status of ["script_review", "approved", "video_review"] as const) expect(canSwapScenes(at(status))).toBe(true);
    for (const status of ["queued", "ready"] as const) expect(canSwapScenes(at(status))).toBe(false);
    expect(canSwapScenes(at("approved", "voice"))).toBe(true);
    expect(canSwapScenes(at("approved", "compose"))).toBe(false);
    expect(canSwapScenes({ ...at("approved"), route: "ai" })).toBe(false);
  });

  it("합성에 쓴 장면과 지금 장면이 다르면 다시 합성해야 한다", () => {
    const scenes = [{ no: 1 }, { no: 2 }];
    const final = { meta: { sceneAssetIds: [10, 11] } };
    expect(scenesChanged(final, scenes, new Map([[1, { id: 10 }], [2, { id: 11 }]]))).toBe(false);
    expect(scenesChanged(final, scenes, new Map([[1, { id: 10 }], [2, { id: 12 }]]))).toBe(true);
    expect(scenesChanged({ meta: {} }, scenes, new Map())).toBe(false); // 기록이 없는 예전 영상
  });
});

describe.skipIf(!testDatabaseUrl)("장면 소재 바꾸기 (실제 DB)", () => {
  let drop: () => Promise<void>;

  beforeAll(async () => {
    const schema = await createMigratedSchema("clipswap");
    drop = schema.drop;
    process.env.DATABASE_URL = schema.url;
  });

  afterAll(async () => {
    const { getPool } = await import("@/lib/db");
    await getPool().end();
    await drop();
  });

  const put = vi.fn(async (pathname: string) => ({ url: `https://blob.test/${pathname}` }));
  const convertImage = vi.fn(async (_url: string, output: string) => writeFile(output, "jpg"));

  /** 새새 열매 쇼츠: 소재 4장을 골라 저장했고 대본이 나와 검토 중. */
  async function setup() {
    const { query } = await import("@/lib/db");
    const store = await import("@/pipeline/clips/store");
    const { savePicks } = await import("@/pipeline/clips/picks");
    const { adoptClips } = await import("@/pipeline/clips/adopt");
    const { createEpisode, getEpisode } = await import("@/pipeline/episodes");
    const { saveScript } = await import("@/pipeline/scripts");
    const { toDraft } = await import("@/pipeline/script/schema");
    const created = await createEpisode({ topic: "펭귄", outline: "", route: "clips", channel: "saesae" });
    const collection = await store.createSearchCollection("펭귄", { episodeId: created.id });
    await store.startCollection(collection.id, null);
    await store.finishCollection(collection.id, {
      keywords: ["king penguin"],
      keywordCostUsd: null,
      sourceResults: {},
      selection: selectClips(Array.from({ length: 4 }, () => photo())),
      fetchedAt: new Map(),
    });
    const clips = await store.listClips(collection.id);
    await savePicks(created, clips.map((c) => c.id));
    await adoptClips(collection.id, { put, convertImage });
    await saveScript(created.id, toDraft(validSubmission()), { source: "generated", warnings: [], model: null, usage: null });
    await query("update episodes set status = 'script_review' where id = $1", [created.id]);
    const episode = async () => (await getEpisode(created.id))!;
    return { id: created.id, episode, clips, collection };
  }

  async function addPool(items: ClipCandidate[]) {
    const { query, transaction } = await import("@/lib/db");
    const { insertClip, listClips } = await import("@/pipeline/clips/store");
    const [{ id }] = await query<{ id: number }>(
      "insert into clip_collections (kind, channel, topic, status) values ('pool', 'saesae', '풀', 'done') returning id",
    );
    await transaction(async (client) => {
      for (const item of items) await insertClip(client, id, item, null, new Date());
    });
    return listClips(id);
  }

  const sceneClip = async (id: number, no: number) => {
    const { listAssets } = await import("@/pipeline/assets");
    const { latestScript } = await import("@/pipeline/scripts");
    const { scenesDone } = await import("@/pipeline/steps/render");
    return scenesDone(await listAssets(id), (await latestScript(id))!.version).get(no)?.meta.title;
  };

  it("대본 검토 중에 풀에서 고르면 저장한 뒤 승인할 때 들어간다. 후보에는 같은 종류·쓸 수 있는 것만", async () => {
    const swap = await import("@/pipeline/clips/swap");
    const { adoptClips } = await import("@/pipeline/clips/adopt");
    const { fillScenesFromPicks, listPicks } = await import("@/pipeline/clips/picks");
    const { decide } = await import("@/pipeline/episodes");
    const store = await import("@/pipeline/clips/store");
    const { query } = await import("@/lib/db");
    const { id, episode, collection } = await setup();
    const pool = await addPool([
      photo({ title: "Emperor Penguin", keyword: "emperor penguin" }),
      photo({ title: "Barn Owl", keyword: "owl" }),
      photo({ title: "Tiny Penguin", width: 640, height: 640 }),
      photo({ title: "Share Penguin", license: shareAlike }),
    ]);
    const emperor = pool.find((c) => c.title === "Emperor Penguin")!;

    const before = (await swap.sceneSwaps(await episode(), [4])).get(4)!;
    expect(before.candidates.map((c) => c.title)).toEqual(["Emperor Penguin"]);
    expect(before).toMatchObject({ keyword: "king penguin", searching: false, saving: false, unsaved: false });

    const chosen = await swap.chooseSwap(await episode(), 4, emperor.id);
    expect(chosen.adopt).toBe(true);
    // 쇼츠 전체의 소재 찾기는 그대로다
    expect((await store.episodeCollection(id))?.id).toBe(collection.id);
    expect(await adoptClips(chosen.collectionId, { put, convertImage })).toBe(1);
    expect(await swap.applySwap(chosen.collectionId)).toBe(false); // 아직 승인 전
    expect((await listPicks(id)).map((c) => c.title)).toEqual(["King Penguin", "King Penguin", "King Penguin", "Emperor Penguin"]);
    expect((await swap.sceneSwaps(await episode(), [4])).get(4)!.waiting?.title).toBe("Emperor Penguin");
    const [used] = await query<{ used: boolean }>("select pool_used_at is not null as used from clip_candidates where id = $1", [emperor.id]);
    expect(used.used).toBe(true);

    expect(await fillScenesFromPicks(await decide(id, "approve-script"))).toBe(4);
    expect(await sceneClip(id, 4)).toBe("Emperor Penguin");
  });

  it("장면에서 새로 찾은 소재로 바꾼다. 저장하는 동안은 합성을 막고, 합성한 뒤 바꾸면 다시 합성해야 한다", async () => {
    const swap = await import("@/pipeline/clips/swap");
    const store = await import("@/pipeline/clips/store");
    const { collectClips } = await import("@/pipeline/clips/collect");
    const { adoptClips } = await import("@/pipeline/clips/adopt");
    const { fillScenesFromPicks } = await import("@/pipeline/clips/picks");
    const { decide } = await import("@/pipeline/episodes");
    const { listAssets, saveAsset } = await import("@/pipeline/assets");
    const { latestScript } = await import("@/pipeline/scripts");
    const { scenesDone } = await import("@/pipeline/steps/render");
    const { needsRecompose } = await import("@/pipeline/composed");
    const { triggerStep } = await import("@/pipeline/trigger");
    const { query } = await import("@/lib/db");
    const { id, episode } = await setup();
    await fillScenesFromPicks(await decide(id, "approve-script"));

    const search = await store.createSearchCollection("Gentoo Penguin", { episodeId: id, sceneNo: 2 });
    await store.startCollection(search.id, null);
    const send = vi.fn();
    const found = await collectClips((await store.getCollection(search.id))!, {
      send,
      adapters: [
        {
          id: "wikimedia",
          label: "Wikimedia",
          availability: () => ({ ok: true }),
          search: async () => [
            photo({ source: "wikimedia", sourceId: "g1", title: "Gentoo" }),
            photo({ source: "wikimedia", sourceId: "g2", title: "Gentoo SA", license: shareAlike }),
            photo({ source: "wikimedia", sourceId: "g3", title: "Gentoo tiny", width: 320, height: 240 }),
          ],
        },
      ],
    });
    expect(send).not.toHaveBeenCalled(); // 영어 검색어는 Claude 를 부르지 않는다
    expect(found.keywords).toEqual(["gentoo penguin"]);
    const [gentoo, ...rest] = await store.listClips(search.id);
    expect([gentoo.title, rest.length]).toEqual(["Gentoo", 0]);

    const { collectionId, adopt } = await swap.chooseSwap(await episode(), 2, gentoo.id);
    expect([collectionId, adopt]).toEqual([search.id, true]);
    await store.requestAdopt(collectionId);
    await expect(triggerStep(id, "compose", async () => {})).rejects.toThrow("장면 2의 새 소재를 저장하는 중");
    await expect(swap.chooseSwap(await episode(), 2, gentoo.id)).rejects.toThrow("저장하는 중");

    // 합성해 둔 영상이 있었다
    const script = (await latestScript(id))!;
    const used = scenesDone(await listAssets(id), script.version);
    await saveAsset({
      episodeId: id,
      kind: "final",
      model: null,
      credits: 0,
      url: "https://blob.test/final.mp4",
      meta: { scriptVersion: script.version, sceneAssetIds: script.scenes.map((s) => used.get(s.no)!.id) },
    });
    await query("update episodes set status = 'video_review' where id = $1", [id]);
    expect(await needsRecompose(await episode())).toBe(false);

    await adoptClips(collectionId, { put, convertImage, download: async () => {} });
    expect(await swap.placeAdopted((await store.getCollection(collectionId))!)).toBe(1);
    await store.finishAdopt(collectionId);
    expect(await sceneClip(id, 2)).toBe("Gentoo");
    expect(await needsRecompose(await episode())).toBe(true);
    // 대본을 다시 승인해도 바꾼 소재가 남는다
    expect(await fillScenesFromPicks(await episode())).toBe(0);
    await expect(triggerStep(id, "compose", async () => {})).resolves.toMatchObject({ step: "compose" });
  });

  it("다른 쇼츠의 소재, 이미 쓰는 소재, 없는 장면은 거절한다", async () => {
    const swap = await import("@/pipeline/clips/swap");
    const mine = await setup();
    const other = await setup();
    await expect(swap.chooseSwap(await mine.episode(), 1, other.clips[0].id)).rejects.toThrow("이 쇼츠나 채널 소재 풀");
    await expect(swap.chooseSwap(await mine.episode(), 1, mine.clips[2].id)).rejects.toThrow("이미 쓰는 소재");
    await expect(swap.chooseSwap(await mine.episode(), 9, other.clips[0].id)).rejects.toThrow("없는 장면");
  });

  it("한 장이 실패해도 나머지는 저장하고, 실패한 것만 알린다", async () => {
    const store = await import("@/pipeline/clips/store");
    const { adoptClips } = await import("@/pipeline/clips/adopt");
    const collection = await store.createSearchCollection("펭귄");
    await store.startCollection(collection.id, null);
    await store.finishCollection(collection.id, {
      keywords: ["penguin"],
      keywordCostUsd: null,
      sourceResults: {},
      selection: selectClips([photo({ title: "A" }), photo({ title: "B", downloadUrl: "https://example.com/bad.jpg" }), photo({ title: "C" })]),
      fetchedAt: new Map(),
    });
    const failing = async (url: string, output: string) => {
      if (url.endsWith("bad.jpg")) throw new Error("받은 사진이 너무 작습니다(75×76).");
      await writeFile(output, "jpg");
    };
    await expect(adoptClips(collection.id, { put, convertImage: failing })).rejects.toThrow(/"B".*너무 작습니다/);
    expect((await store.listClips(collection.id)).filter((c) => c.blobUrl).map((c) => c.title).sort()).toEqual(["A", "C"]);
  });
});
