import { createHmac } from "node:crypto";

// 네이버 검색 자료 두 가지. 키는 GitHub Secrets 에만 있고, 없으면 그 소스만 건너뛴다(발급: docs/apis.md).
//   검색광고 키워드 도구: 한 달 검색 횟수와 연관 검색어
//   검색어 트렌드(데이터랩, 네이버 클라우드 API HUB): 기간별 상대 검색량(가장 많은 때가 100)

const AD_URL = "https://api.searchad.naver.com";
const TREND_URL = "https://naverapihub.apigw.ntruss.com/search-trend/v1/search";
/** 두 API 모두 한 번에 검색어(묶음) 5개까지 */
const BATCH = 5;
const DAY_MS = 86_400_000;

type Env = Record<string, string | undefined>;

export interface AdKeys {
  apiKey: string;
  secretKey: string;
  customerId: string;
}

export interface TrendKeys {
  id: string;
  key: string;
}

export function readAdKeys(env: Env = process.env): AdKeys | null {
  const { NAVER_AD_API_KEY: apiKey, NAVER_AD_SECRET_KEY: secretKey, NAVER_AD_CUSTOMER_ID: customerId } = env;
  return apiKey && secretKey && customerId ? { apiKey, secretKey, customerId } : null;
}

export function readTrendKeys(env: Env = process.env): TrendKeys | null {
  const { NAVER_TREND_CLIENT_ID: id, NAVER_TREND_CLIENT_SECRET: key } = env;
  return id && key ? { id, key } : null;
}

export interface KeywordVolume {
  keyword: string;
  monthlySearches: number;
}

const batches = <T>(items: T[]) => Array.from({ length: Math.ceil(items.length / BATCH) }, (_, i) => items.slice(i * BATCH, (i + 1) * BATCH));

/** 네이버 키워드 도구는 띄어쓰기를 받지 않고, 영어는 대문자로 돌려준다. */
export const naverKeyword = (keyword: string) => keyword.replace(/\s+/g, "").toUpperCase();

/** 10회 미만은 숫자가 아니라 "< 10" 으로 온다. */
const count = (value: number | string) => (typeof value === "number" ? value : /^[\d,]+$/.test(value) ? Number(value.replaceAll(",", "")) : 5);

async function failure(label: string, response: Response): Promise<Error> {
  return new Error(`${label} 조회 실패 (HTTP ${response.status}) ${(await response.text()).slice(0, 200)}`);
}

/** 넣은 검색어와 연관 검색어의 한 달 검색 횟수(네이버가 준 순서). */
export async function fetchVolumes(keys: AdKeys, keywords: string[], fetchImpl: typeof fetch = fetch, now = Date.now()): Promise<KeywordVolume[]> {
  const found = new Map<string, KeywordVolume>();
  for (const batch of batches(keywords.map(naverKeyword))) {
    const timestamp = String(now);
    const signature = createHmac("sha256", keys.secretKey).update(`${timestamp}.GET./keywordstool`).digest("base64");
    const response = await fetchImpl(`${AD_URL}/keywordstool?${new URLSearchParams({ hintKeywords: batch.join(","), showDetail: "1" })}`, {
      headers: { "X-Timestamp": timestamp, "X-API-KEY": keys.apiKey, "X-Customer": keys.customerId, "X-Signature": signature },
    });
    if (!response.ok) throw await failure("네이버 검색량", response);
    const { keywordList = [] } = (await response.json()) as {
      keywordList?: { relKeyword: string; monthlyPcQcCnt: number | string; monthlyMobileQcCnt: number | string }[];
    };
    for (const row of keywordList)
      if (!found.has(row.relKeyword))
        found.set(row.relKeyword, { keyword: row.relKeyword, monthlySearches: count(row.monthlyPcQcCnt) + count(row.monthlyMobileQcCnt) });
  }
  return [...found.values()];
}

const isoDay = (time: number) => new Date(time).toISOString().slice(0, 10);

/** 검색어별로 지난 한 주(월~일)가 그 앞 4주 평균보다 몇 % 늘었는지. today 는 한국 날짜. 검색이 너무 적으면 빠진다. */
export async function fetchChanges(keys: TrendKeys, keywords: string[], today: string, fetchImpl: typeof fetch = fetch): Promise<Map<string, number>> {
  const day = Date.parse(`${today}T00:00:00Z`);
  const monday = day - ((new Date(day).getUTCDay() + 6) % 7) * DAY_MS;
  const lastWeek = isoDay(monday - 7 * DAY_MS);
  const changes = new Map<string, number>();
  for (const batch of batches(keywords)) {
    const response = await fetchImpl(TREND_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "X-NCP-APIGW-API-KEY-ID": keys.id, "X-NCP-APIGW-API-KEY": keys.key },
      body: JSON.stringify({
        startDate: isoDay(monday - 35 * DAY_MS),
        endDate: isoDay(monday - DAY_MS),
        timeUnit: "week",
        keywordGroups: batch.map((keyword) => ({ groupName: keyword, keywords: [keyword] })),
      }),
    });
    if (!response.ok) throw await failure("네이버 검색어 트렌드", response);
    const { results = [] } = (await response.json()) as { results?: { title: string; data: { period: string; ratio: number }[] }[] };
    for (const { title, data } of results) {
      // 검색이 거의 없던 주는 빠져서 온다. 0 으로 센다.
      const before = data.filter((point) => point.period < lastWeek).reduce((sum, point) => sum + point.ratio, 0) / 4;
      const last = data.find((point) => point.period >= lastWeek)?.ratio ?? 0;
      if (before > 0) changes.set(title, Math.round((last / before - 1) * 100));
    }
  }
  return changes;
}
