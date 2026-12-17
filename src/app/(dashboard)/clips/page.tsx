import Link from "next/link";
import { AutoRefresh } from "@/components/auto-refresh";
import { requireSession } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import {
  isDailyEnabled,
  isJobBusy,
  listCollections,
  listSourceStates,
} from "@/pipeline/clips/store";
import { SOURCE_LABELS } from "@/pipeline/clips/types";
import { DailyToggle } from "./clip-forms";
import { channelLabel, listChannels } from "@/pipeline/channels";
import { KEYWORDS_PER_RUN, POOL_MAX, poolStock } from "@/pipeline/clips/pool";
import { JobBadge } from "./job-badge";

export const dynamic = "force-dynamic";

export default async function ClipsPage() {
  await requireSession();
  const [collections, sources, daily, pools] = await Promise.all([
    listCollections(),
    listSourceStates(),
    isDailyEnabled(),
    listChannels().then((channels) =>
      Promise.all(
        channels
          .filter((channel) => channel.route === "clips")
          .map(async (channel) => ({ channel, stock: await poolStock(channel.slug) })),
      ),
    ),
  ]);
  const busy = collections.some(
    (collection) =>
      isJobBusy(collection.status, collection.updatedAt) || isJobBusy(collection.adoptStatus, collection.updatedAt),
  );

  return (
    <>
      <AutoRefresh active={busy} />
      <h1>클립 보관함</h1>
      <p className="muted">
        지금까지 찾은 무료 라이선스 영상입니다. 채택한 클립은 쇼츠 장면에 넣을 수 있습니다. 새로 찾으려면{" "}
        <Link href="/episodes/new?route=clips">편집형</Link> 쇼츠를 만드세요.
      </p>

      <section>
        <h2>최근 찾은 영상</h2>
        {collections.length === 0 ? (
          <p className="muted">아직 찾은 적이 없습니다.</p>
        ) : (
          <ul className="cards">
            {collections.map((collection) => (
              <li key={collection.id}>
                <Link href={`/clips/${collection.id}`} className="card">
                  <div className="row between">
                    <strong>
                      #{collection.id} {collection.kind === "daily" ? "[자동] " : ""}
                      {collection.episodeId ? `[쇼츠 #${collection.episodeId}] ` : ""}
                      {collection.topic}
                    </strong>
                    <JobBadge status={collection.status} />
                  </div>
                  <div className="muted small">
                    {collection.totalSeconds !== null ? `합계 ${collection.totalSeconds}초 · ` : ""}
                    {collection.adoptStatus === "done" ? "채택함 · " : ""}
                    {formatDateTime(collection.createdAt)}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="stack">
        <h2>편집형 소재 풀 매일 채우기</h2>
        <p className="muted small">
          {daily ? "켜짐" : "꺼짐"} · 켜 두면 매일 새벽(03:17 KST, 모델 조회와 같은 실행) 편집형 채널(새새 열매 등)의 소재 풀에 오래 안 쓴
          검색어 {KEYWORDS_PER_RUN}개로 새 소재를 더합니다. 무료 소스만 쓰고 Claude 비용은 없습니다. 안 쓴 소재가 {POOL_MAX}개를 넘으면
          스토리 추천에 여러 번 보여 줬고 오래된 것부터 뺍니다. 검색어는 채널 설정에서 고칩니다.
        </p>
        <DailyToggle enabled={daily} />
        {pools.length ? (
          <ul className="small">
            {pools.map(({ channel, stock }) => (
              <li key={channel.slug}>
                <Link href={`/channels/${channel.slug}/settings#ideas`}>{channelLabel(channel)}</Link> · 안 쓴 소재 {stock}개
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <details>
        <summary>야생동물 영상 원본과 이용 조건 확인</summary>
        <p className="muted small">
          새새 열매 자동 추천에서는 Internet Archive 영상 중 3~30초만 사용합니다.
          긴 원본은 편집형 쇼츠의 소재 찾기에서 미리 볼 수 있습니다.
          영상마다 상업적 이용과 편집 허용 여부를 확인하세요.
        </p>
        <ul className="small">
          <li><a href="https://www.fws.gov/media" target="_blank" rel="noreferrer">미국 어류야생동물청</a> · 관련 영상은 Wikimedia에서도 검색합니다.</li>
          <li><a href="https://www.nps.gov/media/multimedia-search.htm" target="_blank" rel="noreferrer">미국 국립공원청</a> · 퍼블릭 도메인 표기가 분명한 영상만 자동 수집합니다.</li>
          <li><a href="https://doi.org/10.5281/zenodo.14355257" target="_blank" rel="noreferrer">Visual WetlandBirds</a> · 조류 추적 연구 자료로, 원본 이용 조건 확인 전까지 자동 수집에서 제외합니다.</li>
        </ul>
      </details>

      {sources.length > 0 ? (
        <section>
          <h2>소스 호출 현황</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>소스</th>
                  <th>오늘 요청</th>
                  <th>마지막 응답</th>
                  <th>마지막 429</th>
                  <th>대기 해제</th>
                </tr>
              </thead>
              <tbody>
                {sources.map((state) => (
                  <tr key={state.source}>
                    <td>{SOURCE_LABELS[state.source]}</td>
                    <td>{state.requestsToday}</td>
                    <td>{state.lastStatus ?? "—"}</td>
                    <td>{state.last429At ? formatDateTime(state.last429At) : "—"}</td>
                    <td>{state.retryAt ? formatDateTime(state.retryAt) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </>
  );
}
