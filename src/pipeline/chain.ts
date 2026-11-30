import { listAssets } from "@/pipeline/assets";
import type { Episode } from "@/pipeline/episodes";
import { confirmLyrics, getMusicTrack, setAutoMake } from "@/pipeline/music/track";
import type { Step } from "@/pipeline/status";

// 한 Actions 실행 안에서 단계를 이어 간다(cli.ts). 단계가 성공했을 때 다음에 바로 돌릴 단계를 정한다.
//   장면 생성(render) → 합성: 내레이션이 있으면(음악형은 이미지가 다 되면). 크레딧 없음.
//   하박 "자동 만들기": 가사 맞추기(align) → 가사 확정 → 이미지 만들기(render) → 합성.
//     버튼을 누를 때 예상 크레딧을 보여 주고, 누르는 것이 실행 확인이다. 표시는 그 실행이 시작할 때 읽고 바로 끈다
//     (takeAutoMake). 그래서 맞추기가 실패·중단된 뒤 "다시 시도" 를 눌러도 이미지(크레딧)까지 이어 가지 않는다.

/** 이번 실행이 자동 만들기인가: 하박 가사 맞추기이고 표시가 켜져 있으면 끄고 true. 시작 전에 한 번 부른다. */
export async function takeAutoMake(step: Step, episodeId: number): Promise<boolean> {
  if (step !== "align") return false;
  const track = await getMusicTrack(episodeId);
  if (!track?.autoMake) return false;
  await setAutoMake(episodeId, false);
  return true;
}

export async function nextChainedStep(step: Step, episode: Episode, options: { auto?: boolean } = {}): Promise<Step | null> {
  if (step === "render") {
    if (episode.route === "music" || (await listAssets(episode.id, "voice")).length) return "compose";
    return null;
  }
  if (step === "align" && episode.route === "music" && options.auto) {
    await confirmLyrics(episode.id);
    return "render";
  }
  return null;
}
