import Link from "next/link";
import { watchUrl } from "@/pipeline/youtube/links";

export function VideoTitle({ video }: { video: { episodeId: number; videoId: string; title: string } }) {
  return (
    <>
      <Link href={`/episodes/${video.episodeId}`}>{video.title}</Link>{" "}
      <a href={watchUrl(video.videoId)} target="_blank" rel="noreferrer" className="small nowrap">
        영상 보기
      </a>
    </>
  );
}
