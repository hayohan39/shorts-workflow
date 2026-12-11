import { query } from "@/lib/db";

/**
 * 이번 달(한국 시간) 장면·이미지 생성에 쓴 예상 비용(USD). 생성물마다 기록한 meta.costUsd 의 합이다(Gemini).
 * 실제 청구액은 Google AI Studio 의 사용량 화면에서 본다.
 */
export async function monthlyGenerationUsd(): Promise<{ usd: number; count: number }> {
  const [row] = await query<{ usd: string | null; count: number }>(
    `select sum((meta->>'costUsd')::numeric) as usd, count(*)::int as count from assets
      where jsonb_typeof(meta->'costUsd') = 'number'
        and created_at >= date_trunc('month', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul'`,
  );
  return { usd: Number(row?.usd ?? 0), count: row?.count ?? 0 };
}
