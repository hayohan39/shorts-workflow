import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMigratedSchema, testDatabaseUrl } from "./helpers/db";

const OLD = "https://x.public.blob.vercel-storage.com";

describe.skipIf(!testDatabaseUrl)("옛 저장소 파일 옮기기 (실제 DB, 가짜 저장소)", () => {
  let drop: () => Promise<void>;

  beforeAll(async () => {
    const schema = await createMigratedSchema("movefiles");
    drop = schema.drop;
    process.env.DATABASE_URL = schema.url;
  });

  afterAll(async () => {
    const { getPool } = await import("@/lib/db");
    await getPool().end();
    await drop();
  });

  it("쓰는 곳의 주소를 모두 바꾸고, 못 옮긴 것은 그대로 두어 다시 실행하면 이어서 옮긴다", async () => {
    const { query } = await import("@/lib/db");
    const { moveFiles } = await import("@/pipeline/move-files");
    const { createEpisode } = await import("@/pipeline/episodes");
    const { id } = await createEpisode({ topic: "옛 쇼츠", outline: "" });
    for (const url of [`${OLD}/clips/1/2.jpg`, `${OLD}/clips/1/2.jpg`, `${OLD}/episodes/1/final.mp4`, "https://pub-1.r2.dev/a.mp4"])
      await query("insert into assets (episode_id, kind, url, status) values ($1, 'image', $2, 'done')", [id, url]);
    await query("insert into music_tracks (episode_id, audio_url, file_name, duration_seconds) values ($1, $2, 'a.mp3', 30)", [id, `${OLD}/music/1/a.mp3`]);
    await query("update channels set character_image_urls = $1 where slug = 'raccoon'", [[`${OLD}/channels/raccoon/character-a.png`, "https://pub-1.r2.dev/b.png"]]);

    let blocked = true;
    const puts: string[] = [];
    const deps = {
      put: async (pathname: string, _body: Buffer, type: string) => (puts.push(`${pathname} ${type}`), { url: `https://pub-1.r2.dev/${pathname}` }),
      fetchImpl: (async (url: string) =>
        blocked && url.endsWith("final.mp4") ? new Response("blocked", { status: 403 }) : new Response("x", { headers: { "content-type": "image/jpeg" } })) as unknown as typeof fetch,
    };
    const first = await moveFiles(deps);
    expect(first.moved).toBe(3);
    expect(first.failures).toEqual([expect.stringContaining("403")]);
    expect(puts).toContain("clips/1/2.jpg image/jpeg");
    blocked = false;
    expect(await moveFiles(deps)).toEqual({ moved: 1, failures: [] });
    expect(await moveFiles(deps)).toEqual({ moved: 0, failures: [] });
    expect((await query<{ url: string }>("select url from assets order by id")).map((row) => row.url)).toEqual([
      "https://pub-1.r2.dev/clips/1/2.jpg",
      "https://pub-1.r2.dev/clips/1/2.jpg",
      "https://pub-1.r2.dev/episodes/1/final.mp4",
      "https://pub-1.r2.dev/a.mp4",
    ]);
    const [channel] = await query<{ character_image_urls: string[] }>("select character_image_urls from channels where slug = 'raccoon'");
    expect(channel.character_image_urls).toEqual(["https://pub-1.r2.dev/channels/raccoon/character-a.png", "https://pub-1.r2.dev/b.png"]);
  });
});
