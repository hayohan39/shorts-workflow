import { fetchSource } from "../http";
import { SOURCE_LABELS, type ClipCandidate, type SourceAdapter } from "../types";

interface Video {
  id: number;
  url: string;
  duration: number;
  image: string;
  user: { name: string; url: string };
  video_files: { file_type: string; width: number; height: number; link: string }[];
}
interface Photo {
  id: number;
  url: string;
  alt: string;
  width: number;
  height: number;
  photographer: string;
  photographer_url: string;
  src: { medium: string; original: string };
}

// 검색어 자체를 제목으로 쓰면 조류 필터가 무의미해진다. 영상은 Pexels 원본 페이지의 설명을 쓴다.
function candidate(hit: Video | Photo, keyword: string): ClipCandidate[] {
  const video = "video_files" in hit;
  const author = video ? hit.user.name : hit.photographer;
  const page = new URL(hit.url);
  if (page.protocol !== "https:" || page.hostname !== "www.pexels.com") return [];
  const slug = page.pathname.split("/").filter(Boolean).pop()?.replace(/-?\d+$/, "").replaceAll("-", " ");
  const title = (!video && hit.alt?.trim()) || slug || `Pexels #${hit.id}`;
  const base = {
    source: "pexels" as const, keyword, title, author, pageUrl: hit.url,
    authorUrl: video ? hit.user.url : hit.photographer_url,
    license: {
      code: "pexels" as const, name: "Pexels License", url: "https://www.pexels.com/license/",
      raw: { id: hit.id, url: hit.url, author },
    },
  };
  if (!video) {
    if (!hit.src.original.startsWith("https://images.pexels.com/")) return [];
    return [{ ...base, sourceId: `photo-${hit.id}`, media: "image", width: hit.width, height: hit.height,
      durationSec: null, thumbnailUrl: hit.src.medium, previewUrl: hit.src.medium, downloadUrl: hit.src.original }];
  }
  const files = hit.video_files
    .filter(f => f.file_type === "video/mp4" && f.width > 0 && f.height > 0 && /^https:\/\/(videos|player)\.pexels\.com\//.test(f.link))
    .sort((a, b) => a.width * a.height - b.width * b.height);
  const file = files.find(f => Math.min(f.width, f.height) >= 1080) ?? files.at(-1);
  if (!file) return [];
  return [{ ...base, sourceId: String(hit.id), media: "video", width: file.width, height: file.height,
    durationSec: hit.duration, thumbnailUrl: hit.image, previewUrl: files[0].link, downloadUrl: file.link }];
}

export function createPexelsAdapter(env: Record<string, string | undefined>): SourceAdapter {
  const key = env.PEXELS_API_KEY?.trim();
  return {
    id: "pexels",
    label: SOURCE_LABELS.pexels,
    availability: () => key ? { ok: true } : { ok: false, reason: "GitHub Secret PEXELS_API_KEY가 없습니다." },
    async search(keyword, options) {
      if (!key) return [];
      const query = new URLSearchParams({
        query: keyword, per_page: String(Math.min(80, options.limit)), page: String(options.page ?? 1),
      });
      const request = async (path: string) => {
        const response = await fetchSource(`https://api.pexels.com/${path}/search?${query}`, {
          source: "pexels", headers: { Authorization: key }, fetchImpl: options.fetchImpl,
        });
        if (!response.ok) throw new Error(`Pexels 검색 실패 (HTTP ${response.status})`);
        return response.json();
      };
      const { videos }: { videos: Video[] } = await request("videos");
      const { photos }: { photos: Photo[] } = await request("v1");
      return [...videos, ...photos].flatMap(hit => candidate(hit, keyword));
    },
  };
}
