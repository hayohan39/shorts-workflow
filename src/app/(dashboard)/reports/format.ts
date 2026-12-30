import { addDays } from "@/pipeline/stats/report";

export const whole = new Intl.NumberFormat("ko-KR");
export const signed = (value: number) => `${value > 0 ? "+" : ""}${whole.format(value)}`;
export const percent = (value: number) => `${Math.round(value)}%`;
const shortDay = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;
export const weekLabel = (week: string) => `${shortDay(week)}~${shortDay(addDays(week, 6))}`;

export const SORTS = { views: "조회수순", watch: "시청 비율순", recent: "최근순" } as const;
export type Sort = keyof typeof SORTS;

export interface View {
  /** 채널 slug. null 이면 전체 */
  channel: string | null;
  week?: string;
  sort?: Sort;
}

/** 성과 화면 주소. 기본값은 주소에 넣지 않는다. */
export function reportsHref({ channel, week, sort }: View, hash = ""): string {
  const params = new URLSearchParams({ ...(channel ? { channel } : {}), ...(week ? { week } : {}), ...(sort && sort !== "views" ? { sort } : {}) });
  return `/reports${params.size ? `?${params}` : ""}${hash}`;
}
