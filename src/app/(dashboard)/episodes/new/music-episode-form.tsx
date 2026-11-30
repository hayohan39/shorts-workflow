"use client";

import { useActionState } from "react";
import { createMusicEpisodeAction, type MusicEpisodeState } from "../../music-actions";

/** 음악형 새 쇼츠: 바로 만들고 음원 올리기 화면으로 간다(크레딧 없음). 길이는 음원 길이, 제목·컨셉은 가사를 맞출 때 Claude 가 짓는다. */
export function MusicEpisodeForm({ channel }: { channel: string }) {
  const [state, formAction, pending] = useActionState<MusicEpisodeState, FormData>(createMusicEpisodeAction, {});
  return (
    <form action={formAction} className="stack">
      <input type="hidden" name="channel" value={channel} />
      <p className="small">
        음원을 올리면 <strong>음원 전체 길이</strong>가 쇼츠 길이가 됩니다(3분까지). 가사를 붙여 넣고 맞추면 Claude 가 가사를 보고
        제목과 컨셉을 재치 있게 지어 줍니다.
      </p>
      {state.error ? <p className="error">{state.error}</p> : null}
      <button type="submit" disabled={pending}>
        {pending ? "만드는 중…" : "만들고 음원 올리기"}
      </button>
    </form>
  );
}
