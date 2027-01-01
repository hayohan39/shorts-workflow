import { query, transaction } from "@/lib/db";
import { copyToBlob, type BlobPut } from "@/pipeline/providers/blob";

// 옛 저장소(Vercel Blob)에 남은 파일을 R2 로 옮긴다. 한 번 쓰고 지울 코드다(docs/todo.md).
// 복사가 끝난 파일만 DB 주소를 바꾸고 원본은 지우지 않는다. 중간에 멈춰도 다시 실행하면 남은 것만 옮긴다.

const OLD = "https://%.public.blob.vercel-storage.com/%";

async function oldUrls(): Promise<string[]> {
  const rows = await query<{ url: string }>(
    `select url from (
       select url from assets union select audio_url from music_tracks union select unnest(character_image_urls) from channels
     ) files where url like $1 order by url`,
    [OLD],
  );
  return rows.map((row) => row.url);
}

export async function moveFiles(
  deps: { put: BlobPut; fetchImpl?: typeof fetch },
  log: (text: string) => void = () => {},
): Promise<{ moved: number; failures: string[] }> {
  const urls = await oldUrls();
  const failures: string[] = [];
  let moved = 0;
  for (const [index, url] of urls.entries()) {
    try {
      const copied = await copyToBlob(url, new URL(url).pathname.slice(1), deps);
      await transaction(async (client) => {
        await client.query("update assets set url = $2 where url = $1", [url, copied.url]);
        await client.query("update music_tracks set audio_url = $2 where audio_url = $1", [url, copied.url]);
        await client.query("update channels set character_image_urls = array_replace(character_image_urls, $1, $2) where $1 = any(character_image_urls)", [url, copied.url]);
      });
      moved += 1;
    } catch (error) {
      failures.push(`${url}: ${error instanceof Error ? error.message : String(error)}`);
    }
    if ((index + 1) % 20 === 0) log(`${index + 1}/${urls.length}`);
  }
  return { moved, failures };
}
