import { listAssets } from "@/pipeline/assets";
import type { Episode } from "@/pipeline/episodes";
import { confirmLyrics, getMusicTrack, setAutoMake } from "@/pipeline/music/track";
import type { Step } from "@/pipeline/status";

// 한 Actions 실행 안에서 단계를 이어 간다(cli.ts). 단계가 성공했을 때 다음에 바로 돌릴 단계를 정한다.
//   장면 생성(render) → 합성: 내레이션이 있으면(음악형은 이미지가 다 되면). 크레딧 없음.
//   하박 "자동 만들기": 가사 맞추기(align) → 가사 확정 → 이미지 만들기(render) → 합성.
//     버튼을 누를 때 예상 크레딧을 보여 주고, 누르는 것이 실행 확인이다. 이어 가기를 시작하면 표시를 끈다(한 번만).

export async function nextChainedStep(step: Step, episode: Episode): Promise<Step | null> {
  if (step === "render") {
    if (episode.route === "music" || (await listAssets(episode.id, "voice")).length) return "compose";
    return null;
  }
  if (step === "align" && episode.route === "music") {
    const track = await getMusicTrack(episode.id);
    if (!track?.autoMake) return null;
    await setAutoMake(episode.id, false);
    await confirmLyrics(episode.id);
    return "render";
  }
  return null;
}
