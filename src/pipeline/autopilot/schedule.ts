// 자동 운전의 공개 시각 계산(DB 를 모르는 순수 규칙). 한국은 서머타임이 없어 늘 UTC+9 다.

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const KST_MS = 9 * HOUR_MS;

/** 만들고 올리는 데 걸리는 시간. 공개 시각까지 이만큼은 남아 있어야 그 시각에 맞춘다. */
export const MAKE_MS = 3 * HOUR_MS;
/** 공개 시각이 이만큼 앞으로 오면 만든다. 매일 아침 한 번 도니까, 첫 시도가 실패해도 다음 날 아침 한 번 더 할 수 있다. */
export const LEAD_MS = 40 * HOUR_MS;

/** 다음 공개 시각: 마지막 공개(예정)일에서 everyDays 뒤 hour 시. 이미 늦었으면 맞출 수 있는 가장 이른 날의 hour 시. */
export function nextSlot(last: Date | null, everyDays: number, hour: number, now: number): Date {
  const day = (time: number) => Math.floor((time + KST_MS) / DAY_MS);
  const at = (index: number) => index * DAY_MS + hour * HOUR_MS - KST_MS;
  const planned = last ? at(day(last.getTime()) + everyDays) : 0;
  let earliest = at(day(now));
  while (earliest < now + MAKE_MS) earliest += DAY_MS;
  return new Date(Math.max(planned, earliest));
}

/** 지금 만들기 시작할 때인가. */
export function isDue(slot: Date, now: number): boolean {
  return slot.getTime() - now <= LEAD_MS;
}
