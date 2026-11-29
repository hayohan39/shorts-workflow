"use client";

import { upload } from "@vercel/blob/client";
import { useActionState, useState, type ChangeEvent } from "react";
import { IMAGE_CONTENT_TYPES, IMAGE_MAX_BYTES, sceneImageUploadPath } from "@/pipeline/music/rules";
import {
  clearImagePlanAction,
  confirmLyricsAction,
  reopenMusicAction,
  saveImagePlanAction,
  saveSceneImageAction,
  type MusicActionState,
} from "../../music-actions";

/** 버튼 하나짜리 폼(가사 확정·다시 고치기·구성 다시 짜기). */
function ActionButton({
  episodeId,
  action,
  label,
  pendingLabel,
  secondary,
  note,
}: {
  episodeId: number;
  action: (prev: MusicActionState, formData: FormData) => Promise<MusicActionState>;
  label: string;
  pendingLabel: string;
  secondary?: boolean;
  note?: string;
}) {
  const [state, formAction, pending] = useActionState<MusicActionState, FormData>(action, {});
  return (
    <form action={formAction} className="stack">
      <input type="hidden" name="id" value={episodeId} />
      {note ? <p className="muted small">{note}</p> : null}
      <button type="submit" className={secondary ? "secondary" : undefined} disabled={pending}>
        {pending ? pendingLabel : label}
      </button>
      {state.error ? <p className="error small">{state.error}</p> : null}
    </form>
  );
}

export function ConfirmLyricsButton({ episodeId }: { episodeId: number }) {
  return (
    <ActionButton
      episodeId={episodeId}
      action={confirmLyricsAction}
      label="가사 확정하고 이미지 단계로"
      pendingLabel="확정 중…"
      note="확정하면 음원·구간·가사는 잠깁니다(이미지 단계에서 “음원·가사 다시 고치기”로 풀 수 있습니다)."
    />
  );
}

export function ReopenMusicButton({ episodeId }: { episodeId: number }) {
  return (
    <ActionButton
      episodeId={episodeId}
      action={reopenMusicAction}
      label="음원·가사 다시 고치기"
      pendingLabel="되돌리는 중…"
      secondary
    />
  );
}

export function ClearPlanButton({ episodeId }: { episodeId: number }) {
  return (
    <ActionButton
      episodeId={episodeId}
      action={clearImagePlanAction}
      label="구성 다시 짜기"
      pendingLabel="지우는 중…"
      secondary
      note="장면 나누기와 프롬프트를 처음부터 다시 합니다. 다음 이미지 만들기에서 모든 장면을 새로 만듭니다(크레딧)."
    />
  );
}

/** 공통 스타일·장면 프롬프트를 고치고, 다시 만들 장면을 고른다(저장만 한다. 만들기는 아래 버튼). */
export function ImagePlanForm({
  episodeId,
  style,
  scenes,
}: {
  episodeId: number;
  style: string;
  scenes: { no: number; prompt: string; hasImage: boolean }[];
}) {
  const [state, formAction, pending] = useActionState<MusicActionState, FormData>(saveImagePlanAction, {});
  return (
    <form action={formAction} className="stack">
      <input type="hidden" name="id" value={episodeId} />
      <label className="field">
        <span>공통 스타일</span>
        <input name="style" defaultValue={style} maxLength={1000} />
        <small className="muted">모든 장면 프롬프트 뒤에 붙어 한 그림체로 보이게 합니다.</small>
      </label>
      {scenes.map((scene) => (
        <div key={scene.no} className="stack">
          <label className="field">
            <span>{scene.no}번 장면 프롬프트</span>
            <textarea name={`prompt-${scene.no}`} rows={3} maxLength={1000} defaultValue={scene.prompt} />
          </label>
          {scene.hasImage ? (
            <label className="inline-check small">
              <input type="checkbox" name={`regenerate-${scene.no}`} />이 장면 이미지를 다시 만들기
            </label>
          ) : null}
        </div>
      ))}
      {state.error ? <p className="error small">{state.error}</p> : null}
      {state.saved ? <p className="ok small">저장했습니다. 다시 만들 장면은 위의 이미지 만들기 버튼으로 만듭니다.</p> : null}
      <button type="submit" className="secondary" disabled={pending}>
        {pending ? "저장 중…" : "구성 저장"}
      </button>
    </form>
  );
}

/** 장면 이미지 직접 올리기(크레딧 없음). 브라우저가 Blob 에 바로 올리고 주소를 저장한다. */
export function SceneImageUploader({ episodeId, sceneNo }: { episodeId: number; sceneNo: number }) {
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function onChange(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    setError(null);
    if (!IMAGE_CONTENT_TYPES.includes(file.type)) return setError("jpg·png·webp 이미지만 올릴 수 있습니다.");
    if (file.size > IMAGE_MAX_BYTES) return setError(`이미지가 ${IMAGE_MAX_BYTES / 1024 / 1024}MB 를 넘습니다.`);
    try {
      const blob = await upload(sceneImageUploadPath(episodeId, sceneNo, file.name), file, {
        access: "public",
        handleUploadUrl: "/api/music/upload",
        contentType: file.type,
        onUploadProgress: ({ percentage }) => setProgress(`올리는 중 ${Math.round(percentage)}%`),
      });
      setProgress("저장 중");
      const result = await saveSceneImageAction({ episodeId, sceneNo, url: blob.url });
      if (result.error) setError(result.error);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      setError(
        /client token/i.test(message) ? "업로드를 준비하지 못했습니다. 다시 로그인했는지, 이미지 단계인지 확인하세요." : message,
      );
    } finally {
      setProgress(null);
    }
  }

  return (
    <div className="stack">
      <label className="field small">
        <span>직접 올리기</span>
        <input type="file" accept={IMAGE_CONTENT_TYPES.join(",")} onChange={onChange} disabled={progress !== null} />
      </label>
      {progress ? <p className="small">{progress}…</p> : null}
      {error ? <p className="error small">{error}</p> : null}
    </div>
  );
}
