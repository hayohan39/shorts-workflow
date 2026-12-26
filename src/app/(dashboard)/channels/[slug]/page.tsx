import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/auto-refresh";
import { EpisodeCards } from "@/components/episode-cards";
import { requireSession } from "@/lib/auth";
import { parkedEpisodes } from "@/pipeline/autopilot/topics";
import { getChannel } from "@/pipeline/channels";
import { listEpisodes } from "@/pipeline/episodes";
import { isBusy } from "@/pipeline/status";
import { ROUTE_LABELS, ROUTE_STAGES, stageLabel } from "@/pipeline/workflow";

export const dynamic = "force-dynamic";

/** 채널의 에피소드 목록. */
export default async function ChannelPage({ params }: PageProps<"/channels/[slug]">) {
  await requireSession();
  const channel = await getChannel((await params).slug);
  if (!channel) notFound();
  const [all, { dropped }] = await Promise.all([listEpisodes({ channel: channel.slug }), parkedEpisodes()]);
  // 자동 운전에서 탈락한 주제는 자동 운전 화면에 모아 둔다.
  const episodes = all.filter((episode) => !dropped.has(episode.id));
  const newHref = `/episodes/new?channel=${channel.slug}`;

  return (
    <>
      <AutoRefresh active={episodes.some(isBusy)} />
      <div className="row between page-head">
        <span className="muted small">쇼츠 {episodes.length}개</span>
        <Link href={newHref} className="button">
          + 새 쇼츠
        </Link>
      </div>
      {episodes.length === 0 ? (
        <div className="empty">
          <p>아직 쇼츠가 없습니다.</p>
          <p className="muted small">
            {ROUTE_LABELS[channel.route]}: {ROUTE_STAGES[channel.route].map((stage) => stageLabel(channel.route, stage)).join(" → ")}
          </p>
          <Link href={newHref} className="button">
            첫 쇼츠 만들기
          </Link>
        </div>
      ) : (
        <EpisodeCards episodes={episodes} />
      )}
    </>
  );
}
