"use client";

import Image from "next/image";
import { upload } from "@vercel/blob/client";
import { useActionState, useState, useTransition, type ChangeEvent } from "react";
import {
  CHARACTER_DESCRIPTION_MAX,
  CHARACTER_IMAGE_MAX_BYTES,
  CHARACTER_IMAGE_TYPES,
  CHARACTER_NAME_MAX,
  characterUploadPath,
  type ChannelCharacter,
} from "@/pipeline/character";
import { saveCharacterImageAction, updateCharacterAction, type ChannelSettingsState } from "../../actions";

/**
 * 채널 대표 캐릭터: 참고 이미지 올리기·바꾸기·지우기, 이름·설명, 장면 생성에 쓸지.
 * 켜져 있고 이미지가 있으면 AI 이미지 장면 중 캐릭터가 나오는 장면을 참고 이미지 모델로 만든다. 아니면 지금처럼 만든다.
 */
export function CharacterForm({ slug, character, usage }: { slug: string; character: ChannelCharacter; usage: string }) {
  const [state, formAction, pending] = useActionState<ChannelSettingsState, FormData>(updateCharacterAction, {});
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, startRemove] = useTransition();

  async function onChange(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    setError(null);
    if (!CHARACTER_IMAGE_TYPES.includes(file.type)) return setError("jpg·png·webp 이미지만 올릴 수 있습니다.");
    if (file.size > CHARACTER_IMAGE_MAX_BYTES)
      return setError(`이미지가 ${CHARACTER_IMAGE_MAX_BYTES / 1024 / 1024}MB 를 넘습니다.`);
    try {
      const blob = await upload(characterUploadPath(slug, file.name), file, {
        access: "public",
        handleUploadUrl: "/api/channels/character/upload",
        contentType: file.type,
        onUploadProgress: ({ percentage }) => setProgress(`올리는 중 ${Math.round(percentage)}%`),
      });
      setProgress("저장 중");
      const result = await saveCharacterImageAction({ slug, url: blob.url });
      if (result.error) setError(result.error);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      setError(/client token/i.test(message) ? "업로드를 준비하지 못했습니다. 다시 로그인했는지 확인하세요." : message);
    } finally {
      setProgress(null);
    }
  }

  const remove = () =>
    startRemove(async () => {
      if (!window.confirm("캐릭터 참고 이미지를 지울까요? 지우면 장면은 캐릭터 참고 없이 만듭니다.")) return;
      const result = await saveCharacterImageAction({ slug, url: null });
      if (result.error) setError(result.error);
    });

  return (
    <div className="stack">
      {character.imageUrl ? (
        <div className="stack">
          <Image
            className="character-image"
            src={character.imageUrl}
            alt="캐릭터 참고 이미지"
            width={512}
            height={512}
            unoptimized
          />
          <button type="button" className="secondary" onClick={remove} disabled={removing}>
            {removing ? "지우는 중…" : "참고 이미지 지우기"}
          </button>
        </div>
      ) : (
        <p className="muted small">아직 참고 이미지가 없습니다. 이미지가 없으면 장면은 지금처럼 캐릭터 없이 만듭니다.</p>
      )}
      <label className="field">
        <span>{character.imageUrl ? "참고 이미지 바꾸기" : "참고 이미지 올리기"}</span>
        <input type="file" accept={CHARACTER_IMAGE_TYPES.join(",")} onChange={onChange} disabled={progress !== null} />
        <small className="muted">
          배경이 단순하고 캐릭터 전신이나 얼굴이 잘 보이는 한 장이 좋습니다(jpg·png·webp, 10MB 까지).
        </small>
      </label>
      {progress ? <p className="small">{progress}…</p> : null}
      {error ? <p className="error small">{error}</p> : null}

      <form action={formAction} className="stack">
        <input type="hidden" name="slug" value={slug} />
        <label className="field">
          <span>캐릭터 이름</span>
          <input name="name" maxLength={CHARACTER_NAME_MAX} defaultValue={character.name} placeholder="예: 라쿤씨" />
        </label>
        <label className="field">
          <span>설명 (선택)</span>
          <textarea
            name="description"
            rows={3}
            maxLength={CHARACTER_DESCRIPTION_MAX}
            defaultValue={character.description}
            placeholder="예: 동그란 안경을 쓴 너구리. 차분하고 다정한 피부 상담사 말투."
          />
          <small className="muted">
            Claude 가 어느 장면에 캐릭터를 넣을지 정할 때 참고합니다. 생김새는 참고 이미지로 맞춥니다.
          </small>
        </label>
        <label className="choice small">
          <input type="checkbox" name="enabled" defaultChecked={character.enabled} />
          <span>장면 생성에 캐릭터 쓰기 ({usage})</span>
        </label>
        {state.error ? <p className="error">{state.error}</p> : null}
        {state.saved ? <p className="ok">저장했습니다.</p> : null}
        <button type="submit" className="secondary" disabled={pending}>
          {pending ? "저장 중…" : "캐릭터 저장"}
        </button>
      </form>
    </div>
  );
}
