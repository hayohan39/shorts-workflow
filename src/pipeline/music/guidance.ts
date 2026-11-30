import type { Episode } from "@/pipeline/episodes";
import { currentPrompts, scriptPromptKey } from "@/pipeline/prompts";

// 하박에서 Claude 에게 같이 보내는 사용자 지시(제목·컨셉 짓기, 장면 이미지 프롬프트 쓰기 둘 다).
//   guide: 채널 설정의 "채널 지침"(모든 하박 곡에 공통, 버전으로 남는다. 키는 대본 지침과 같은 script:<채널>)
//   direction: 쇼츠마다 가사 탭의 "제작 방향"(episodes.script_direction)

export interface MusicGuidance {
  guide: string;
  direction: string;
}

export async function musicGuidance(episode: Pick<Episode, "channel" | "scriptDirection">): Promise<MusicGuidance> {
  const prompts = await currentPrompts([scriptPromptKey(episode.channel)]);
  return { guide: prompts.get(scriptPromptKey(episode.channel))?.body.trim() ?? "", direction: episode.scriptDirection.trim() };
}

/** 사용자 메시지에 붙일 지시 블록(비어 있으면 빈 배열). */
export function guidanceLines(guidance: Partial<MusicGuidance>, labels: { guide: string; direction: string }): string[] {
  return [
    ...(guidance.guide?.trim() ? ["", `${labels.guide}:`, guidance.guide.trim()] : []),
    ...(guidance.direction?.trim() ? ["", `${labels.direction}:`, guidance.direction.trim()] : []),
  ];
}
