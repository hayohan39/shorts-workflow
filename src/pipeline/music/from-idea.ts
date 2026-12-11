import type { Idea } from "@/pipeline/ideas/store";
import { DIRECTION_MAX } from "@/pipeline/script/schema";
import { sunoPrompt } from "@/pipeline/music/suno";

// 하박 추천에서 고른 기획안 → 음악형 쇼츠. 음원은 사용자가 Suno 로 만들어 올린다.
//   topic   : 기획안 제목(가사를 맞추면 Claude 가 가사를 보고 다시 짓는다)
//   outline : Suno 프롬프트 + 한 줄 아이디어 + 느낌(음원 탭의 "컨셉"에 보여 Suno 에 옮겨 쓰기 좋게)
//   direction: 사용자가 적은 제작 방향 + 기획 제목·아이디어(제목 짓기·이미지 프롬프트가 기획을 알게)

export function musicEpisodeFromIdea(
  idea: Pick<Idea, "hook" | "musicStyle">,
  edited: { title: string; outline: string; direction: string },
): { topic: string; outline: string; scriptDirection: string } {
  const outline = [
    `Suno 프롬프트: ${sunoPrompt(edited.outline)}`,
    "",
    `아이디어: ${idea.hook}`,
    ...(idea.musicStyle ? [`느낌: ${idea.musicStyle}`] : []),
  ].join("\n");
  const plan = `기획: ${edited.title.trim()} / 아이디어: ${idea.hook}`;
  const direction = [edited.direction.trim(), plan].filter(Boolean).join("\n");
  return { topic: edited.title, outline: outline.trim(), scriptDirection: direction.slice(0, DIRECTION_MAX) };
}
