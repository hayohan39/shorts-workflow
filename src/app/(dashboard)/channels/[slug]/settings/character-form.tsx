"use client";

import Image from "next/image";
import { upload } from "@vercel/blob/client";
import { useActionState, useState, useTransition, type ChangeEvent } from "react";
import {
  CHARACTER_DESCRIPTION_MAX,
  CHARACTER_NOTES_MAX,
  CHARACTER_IMAGE_MAX_BYTES,
  CHARACTER_IMAGE_TYPES,
  CHARACTER_IMAGES_MAX,
  CHARACTER_NAME_MAX,
  characterUploadPath,
  type ChannelCharacter,
} from "@/pipeline/character";
import { changeCharacterImageAction, updateCharacterAction, type ChannelSettingsState } from "../../actions";

/**
 * 채널 대표 캐릭터: 참고 이미지 여러 장(첫 장이 대표) 올리기·대표로·지우기, 이름·설명, 장면 생성에 쓸지.
 * 켜져 있고 이미지가 있으면 AI 이미지 장면 중 캐릭터가 나오는 장면을 참고 이미지 모델로 만든다. 아니면 지금처럼 만든다.
 */
export function CharacterForm({ slug, character, usage }: { slug: string; character: ChannelCharacter; usage: string }) {
  const [state, formAction, pending] = useActionState<ChannelSettingsState, FormData>(updateCharacterAction, {});
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, startRemove] = useTransition();

  const images = character.imageUrls;
  const full = images.length >= CHARACTER_IMAGES_MAX;

  /** 고른 파일을 남은 칸만큼 차례로 올린다. 형식·크기가 맞지 않는 파일은 건너뛰고 이유를 모아 보여 준다. */
  async function onChange(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const picked = Array.from(input.files ?? []);
    input.value = "";
    if (!picked.length) return;
    setError(null);
    const problems: string[] = [];
    const room = CHARACTER_IMAGES_MAX - images.length;
    if (picked.length > room) problems.push(`${CHARACTER_IMAGES_MAX}장까지라 앞의 ${room}장만 올립니다.`);
    const files = picked.slice(0, room).filter((file) => {
      if (!CHARACTER_IMAGE_TYPES.includes(file.type)) problems.push(`${file.name}: jpg·png·webp 이미지만 올릴 수 있습니다.`);
      else if (file.size > CHARACTER_IMAGE_MAX_BYTES)
        problems.push(`${file.name}: ${CHARACTER_IMAGE_MAX_BYTES / 1024 / 1024}MB 를 넘습니다.`);
      else return true;
      return false;
    });
    try {
      for (const [index, file] of files.entries()) {
        const step = files.length > 1 ? `${index + 1}/${files.length} ` : "";
        const blob = await upload(characterUploadPath(slug, file.name), file, {
          access: "public",
          handleUploadUrl: "/api/channels/character/upload",
          contentType: file.type,
          onUploadProgress: ({ percentage }) => setProgress(`${step}올리는 중 ${Math.round(percentage)}%`),
        });
        setProgress(`${step}저장 중`);
        const result = await changeCharacterImageAction({ slug, op: "add", url: blob.url });
        if (result.error) problems.push(`${file.name}: ${result.error}`);
      }
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      problems.push(/client token/i.test(message) ? "업로드를 준비하지 못했습니다. 다시 로그인했는지 확인하세요." : message);
    } finally {
      setProgress(null);
      if (problems.length) setError(problems.join("\n"));
    }
  }

  const change = (op: "remove" | "primary", url: string) =>
    startRemove(async () => {
      if (op === "remove" && !window.confirm("이 참고 이미지를 지울까요? 모두 지우면 장면은 캐릭터 참고 없이 만듭니다.")) return;
      const result = await changeCharacterImageAction({ slug, op, url });
      if (result.error) setError(result.error);
    });

  return (
    <div className="stack">
      {images.length ? (
        <ul className="character-images">
          {images.map((url, index) => (
            <li key={url} className="stack">
              <Image
                className="character-image"
                src={url}
                alt={`캐릭터 참고 이미지 ${index + 1}`}
                width={256}
                height={256}
                unoptimized
              />
              {index === 0 ? (
                <span className="small">대표</span>
              ) : (
                <button type="button" className="link small" onClick={() => change("primary", url)} disabled={removing}>
                  대표로
                </button>
              )}
              <button type="button" className="link small" onClick={() => change("remove", url)} disabled={removing}>
                지우기
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">아직 참고 이미지가 없습니다. 이미지가 없으면 장면은 지금처럼 캐릭터 없이 만듭니다.</p>
      )}
      <label className="field">
        <span>
          참고 이미지 추가 ({images.length}/{CHARACTER_IMAGES_MAX})
        </span>
        <input
          type="file"
          multiple
          accept={CHARACTER_IMAGE_TYPES.join(",")}
          onChange={onChange}
          disabled={progress !== null || full}
        />
        <small className="muted">
          {full
            ? `${CHARACTER_IMAGES_MAX}장까지입니다. 하나를 지운 뒤 올리세요.`
            : "여러 장을 한 번에 골라도 됩니다. 정면·옆모습·전신처럼 여러 각도를 올리면 생김새를 더 잘 맞춥니다. 첫 장이 대표이고, 이미지를 만들 때 앞의 3장까지 함께 보냅니다(jpg·png·webp, 한 장 10MB 까지)."}
        </small>
      </label>
      {progress ? <p className="small">{progress}…</p> : null}
      {error ? <p className="error small prewrap">{error}</p> : null}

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
        <label className="field">
          <span>표현 지침 (선택)</span>
          <textarea
            name="imageNotes"
            rows={3}
            maxLength={CHARACTER_NOTES_MAX}
            defaultValue={character.imageNotes}
            placeholder="예: 발톱은 그리지 않는다. 털은 매끈하고 부드럽게, 털 한 올 한 올 같은 미세한 표현은 하지 않는다."
          />
          <small className="muted">캐릭터가 나오는 장면 이미지를 만들 때 프롬프트 끝에 그대로 붙여 꼭 지키게 합니다.</small>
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
