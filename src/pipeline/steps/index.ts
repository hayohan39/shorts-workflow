import type { StepHandlers } from "@/pipeline/runner";
import { runAlignStep } from "@/pipeline/steps/align";
import { runComposeStep } from "@/pipeline/steps/compose";
import { runMusicComposeStep } from "@/pipeline/steps/music-compose";
import { runMusicImagesStep } from "@/pipeline/steps/music-images";
import { runRenderStep } from "@/pipeline/steps/render";
import { runScriptStep } from "@/pipeline/steps/script";
import { runRescheduleStep, runUploadStep } from "@/pipeline/steps/upload";
import { runVoiceStep } from "@/pipeline/steps/voice";

// 단계별 작업. 각 단계는 해당 PR 에서 채운다:
//   script ④ · voice ⑤-1 · render ⑤-2 · compose ⑥ · upload ⑦  (docs/mvp-plan.md)
// 비어 있는 단계를 실행하면 "아직 구현되지 않았습니다" 로 실패 처리된다.

export const handlers: StepHandlers = {
  script: (episode, context) => runScriptStep(episode, { progress: context.progress }),
  voice: async (episode, context) => {
    await runVoiceStep(episode, { progress: context.progress });
  },
  // 음악형(하박)의 render 는 장면 생성 대신 곡 구간 이미지 만들기.
  render: async (episode, context) => {
    if (episode.route === "music") await runMusicImagesStep(episode, { progress: context.progress });
    else await runRenderStep(episode, { progress: context.progress });
  },
  compose: async (episode, context) => {
    if (episode.route === "music") await runMusicComposeStep(episode, { progress: context.progress });
    else await runComposeStep(episode, { progress: context.progress });
  },
  upload: async (episode, context) => {
    await runUploadStep(episode, { progress: context.progress });
  },
  reschedule: async (episode, context) => {
    await runRescheduleStep(episode, { progress: context.progress });
  },
  align: async (episode, context) => {
    await runAlignStep(episode, { progress: context.progress });
  },
};
