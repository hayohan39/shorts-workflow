import { fetchSourceJson } from "../http";
import { classifyCreativeCommons } from "../license";
import { SOURCE_LABELS, type SourceAdapter } from "../types";

interface Photo {
  id: string;
  title: string | null;
  creator: string | null;
  creator_url: string | null;
  foreign_landing_url: string;
  url: string;
  thumbnail: string;
  width: number;
  height: number;
  license: string;
  license_url: string;
  mature: boolean;
}

// 임의의 외부 호스트를 내려받지 않도록 Flickr 원본으로 한정한다.
export function createOpenverseAdapter(): SourceAdapter {
  return {
    id: "openverse", label: SOURCE_LABELS.openverse,
    availability: () => ({ ok: true }),
    async search(keyword, options) {
      const params = new URLSearchParams({
        q: keyword, source: "flickr", license: "by,by-sa,cc0", mature: "false",
        page_size: String(Math.min(20, options.limit)), page: String(options.page ?? 1),
      });
      const { results } = await fetchSourceJson<{ results: Photo[] }>(
        `https://api.openverse.org/v1/images/?${params}`, { source: "openverse", fetchImpl: options.fetchImpl },
      );
      return results.flatMap(photo => {
        if (photo.mature || !photo.title || !photo.creator || !photo.foreign_landing_url?.startsWith("https://")) return [];
        if (!/^https:\/\/(live|farm\d+)\.staticflickr\.com\//.test(photo.url)) return [];
        const license = classifyCreativeCommons({ url: photo.license_url }, {
          provider: "flickr", license: photo.license, url: photo.license_url, id: photo.id,
        });
        if (!license || !["by", "by-sa", "cc0"].includes(photo.license) ||
          license.code !== (photo.license === "cc0" ? "cc0" : `cc-${photo.license}`)) return [];
        return [{
          source: "openverse" as const, sourceId: photo.id, keyword, media: "image" as const,
          title: photo.title, author: photo.creator, authorUrl: photo.creator_url,
          pageUrl: photo.foreign_landing_url, thumbnailUrl: photo.thumbnail, previewUrl: photo.thumbnail,
          downloadUrl: photo.url, width: photo.width, height: photo.height, durationSec: null, license,
        }];
      });
    },
  };
}
