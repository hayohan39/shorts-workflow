import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createMigratedSchema, testDatabaseUrl } from "./helpers/db";
import { validSubmission } from "./helpers/script";
import { getPool, query } from "@/lib/db";
import { reeditEpisode } from "@/pipeline/reedit";
import { createEpisode, deleteEpisode, getEpisode } from "@/pipeline/episodes";
import { latestScript, saveScript, saveEditedScript } from "@/pipeline/scripts";
import { lengthRules, toDraft } from "@/pipeline/script/schema";
import { listAssets, saveAsset } from "@/pipeline/assets";
import { runnableStep } from "@/pipeline/trigger";

describe.skipIf(!testDatabaseUrl)("업로드한 생성형 쇼츠 재편집", () => {
  let drop: () => Promise<void>;
  beforeAll(async () => {
    const schema = await createMigratedSchema("reedit");
    drop = schema.drop;
    process.env.DATABASE_URL = schema.url;
  });
  afterAll(async () => {
    await getPool().end();
    await drop();
  });

  async function original() {
    const { id } = await createEpisode({ topic: "나이아신아미드", outline: "피부" });
    const draft = toDraft(validSubmission());
    await saveScript(id, draft, { source: "generated", model: null, warnings: [], usage: null });
    const base = { episodeId: id, credits: 0, model: "model" };
    const voice = await saveAsset({ ...base, kind: "voice", url: "voice", meta: { chars: 42, scriptVersion: 1 } });
    for (const scene of draft.scenes) {
      await saveAsset({ ...base, sceneNo: scene.no, kind: scene.kind, url: "scene" + scene.no,
        meta: { scriptVersion: 1, costUsd: 1 } });
    }
    await saveAsset({ ...base, kind: "final", url: "final", meta: { narrationAssetId: voice.id } });
    await query("update episodes set status='uploaded', youtube_video_id='youtube' where id=$1", [id]);
    return id;
  }

  const files = () => ({
    duplicate: vi.fn(async (_url: string, path: string) => "https://blob.example/" + path),
    discard: vi.fn<(urls: string[]) => Promise<void>>().mockResolvedValue(undefined),
  });

  it("선택 없이 복사하면 곧바로 무료 합성할 수 있고 복사본을 지워도 원본은 남는다", async () => {
    const id = await original();
    const draft = await reeditEpisode(id, [], files());
    const episode = (await getEpisode(draft))!;
    expect(episode.youtubeVideoId).toBeNull();
    expect(runnableStep(episode)).toBe("compose");
    const assets = await listAssets(draft);
    expect(assets).toHaveLength(5);
    expect(assets.every(a => a.url?.includes(`episodes/${draft}/`) && !a.meta.costUsd && !a.meta.chars)).toBe(true);
    await deleteEpisode(draft);
    expect(await getEpisode(id)).toMatchObject({ status: "uploaded", youtubeVideoId: "youtube" });
    expect(await listAssets(id)).toHaveLength(6);
  });

  it("선택한 영상만 이미지로 바꾸고 혼합 대본도 수정한다", async () => {
    const id = await original();
    const draft = await reeditEpisode(id, [1], files());
    expect(runnableStep((await getEpisode(draft))!)).toBe("render");
    expect((await listAssets(draft)).some(a => a.sceneNo === 1)).toBe(false);
    const script = (await latestScript(draft))!;
    expect(script.scenes.map(s => s.kind)).toEqual(["image", "image", "video", "image"]);
    expect((await latestScript(id))!.scenes[0].kind).toBe("video");
    const edited = await saveEditedScript(script, { narrations: script.scenes.map(s => s.narration),
      title: "수정", description: "설명", tags: "태그" }, lengthRules(null));
    expect(edited.version).toBe(2);
  });

  it("잘못된 선택과 실행 중인 원본은 거절하고 파일 복사 실패 시 변경을 되돌린다", async () => {
    const id = await original();
    const storage = files();
    await expect(reeditEpisode(id, [2], storage)).rejects.toThrow("영상 장면");
    await query("update episodes set step_state='running' where id=$1", [id]);
    await expect(reeditEpisode(id, [], storage)).rejects.toThrow("업로드 완료");
    expect(storage.duplicate).not.toHaveBeenCalled();
    await query("update episodes set step_state=null where id=$1", [id]);
    storage.duplicate.mockRejectedValueOnce(new Error("복사 실패"));
    await expect(reeditEpisode(id, [], storage)).rejects.toThrow("복사 실패");
    expect(storage.discard.mock.calls[0][0]).toHaveLength(4);
    expect(await query("select id from episodes where id > $1", [id])).toHaveLength(0);
  });
});
