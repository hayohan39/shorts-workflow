"use client";

import { useTransition } from "react";
import { deleteEpisodeAction } from "@/app/(dashboard)/actions";

/** 쇼츠 목록 카드 옆의 삭제 버튼. 한 번 더 물어본 뒤 지우고 목록을 새로 그린다(되돌릴 수 없음). */
export function DeleteEpisodeButton({
  id,
  title,
  uploaded,
  scheduled,
  busy,
}: {
  id: number;
  title: string;
  /** 유튜브에 올린 영상이 있는가 */
  uploaded: boolean;
  /** 예약 공개로 올려 두었는가 */
  scheduled: boolean;
  /** 진행 중인 단계가 있는가 */
  busy: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const remove = () => {
    if (busy) {
      window.alert("진행 중인 단계가 끝난 뒤에 지울 수 있습니다.");
      return;
    }
    const lines = [
      `#${id} "${title}" 쇼츠를 삭제할까요?`,
      "대본·내레이션·장면·음원·완성 영상과 업로드 기록을 모두 지웁니다. 되돌릴 수 없습니다.",
      ...(uploaded
        ? [
            `유튜브에 올린 영상은 지워지지 않습니다${scheduled ? "(예약 공개도 그대로 진행됩니다)" : ""}. 필요하면 YouTube Studio 에서 지우세요.`,
          ]
        : []),
    ];
    if (!window.confirm(lines.join("\n\n"))) return;
    startTransition(async () => {
      const form = new FormData();
      form.set("id", String(id));
      form.set("confirm", "on");
      const result = await deleteEpisodeAction({}, form);
      if (result.error) window.alert(result.error);
    });
  };
  return (
    <button
      type="button"
      className="card-delete"
      onClick={remove}
      disabled={pending}
      aria-label={`#${id} 쇼츠 삭제`}
      title={busy ? "진행 중인 단계가 끝난 뒤에 지울 수 있습니다" : "쇼츠 삭제"}
    >
      {pending ? "…" : "🗑"}
    </button>
  );
}
