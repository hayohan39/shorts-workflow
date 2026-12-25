// 구글 트렌드 "지금 급상승" RSS(한국). 키가 필요 없다. 공식 API 가 아니라서 형식이 바뀌면 실패로 알린다.

const FEED_URL = "https://trends.google.com/trending/rss?geo=KR";

export interface TrendSearch {
  keyword: string;
  /** "2000+" → 2000 */
  traffic: number;
  newsTitle: string | null;
  newsUrl: string | null;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decode(text: string): string {
  return text
    .replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, "$1")
    .replace(/&#(x?)([0-9a-f]+);/gi, (_, hex, code) => String.fromCodePoint(parseInt(code, hex ? 16 : 10)))
    .replace(/&(amp|lt|gt|quot|apos);/g, (_, name) => ENTITIES[name])
    .trim();
}

const tag = (xml: string, name: string) => {
  const match = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml);
  return match ? decode(match[1]) || null : null;
};

export function parseTrends(xml: string): TrendSearch[] {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].flatMap(([, item]) => {
    // 뉴스 제목이 아니라 검색어(첫 title)를 읽는다.
    const keyword = tag(item, "title");
    const url = tag(item, "ht:news_item_url");
    return keyword
      ? [
          {
            keyword,
            traffic: Number((tag(item, "ht:approx_traffic") ?? "").replace(/\D/g, "")) || 0,
            newsTitle: tag(item, "ht:news_item_title"),
            newsUrl: url && /^https?:\/\//.test(url) ? url : null,
          },
        ]
      : [];
  });
}

export async function fetchTrends(fetchImpl: typeof fetch = fetch): Promise<TrendSearch[]> {
  const response = await fetchImpl(FEED_URL);
  if (!response.ok) throw new Error(`구글 급상승 검색어 조회 실패 (HTTP ${response.status})`);
  const trends = parseTrends(await response.text());
  if (!trends.length) throw new Error("구글 급상승 검색어를 읽지 못했습니다(형식이 바뀌었을 수 있음).");
  return trends;
}
