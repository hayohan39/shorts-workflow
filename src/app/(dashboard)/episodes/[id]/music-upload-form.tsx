"use client";

import { useActionState } from "react";
import { UPLOAD_DESCRIPTION_MAX, UPLOAD_TAGS_MAX, UPLOAD_TITLE_MAX } from "@/pipeline/music/rules";
import { saveMusicUploadAction, type MusicActionState } from "../../music-actions";

/** 하박 유튜브 제목·설명·태그 고치기. 처음 값은 Claude 가 지은 제목·컨셉 + 채널 끝문구. 저장해야 업로드에 쓰인다. */
export function MusicUploadForm({
  episodeId,
  title,
  description,
  tags,
  synthetic,
  saved,
  editable,
}: {
  episodeId: number;
  title: string;
  description: string;
  tags: string;
  synthetic: boolean;
  /** 화면에서 고쳐 저장한 적이 있는가(없으면 기본값을 보여 준다) */
  saved: boolean;
  editable: boolean;
}) {
  const [state, formAction, pending] = useActionState<MusicActionState, FormData>(saveMusicUploadAction, {});
  return (
    <form action={formAction} className="stack">
      <input type="hidden" name="id" value={episodeId} />
      <h2>유튜브 제목·설명·태그</h2>
      {!saved ? (
        <p className="muted small">
          Claude 가 지은 곡 제목·컨셉과 채널 설명 끝문구로 채워 두었습니다. 고치지 않으면 이대로 올립니다.
        </p>
      ) : null}
      <label className="field">
        <span>제목</span>
        <input name="title" required maxLength={UPLOAD_TITLE_MAX} defaultValue={title} disabled={!editable} />
      </label>
      <label className="field">
        <span>설명</span>
        <textarea
          name="description"
          rows={6}
          maxLength={UPLOAD_DESCRIPTION_MAX}
          defaultValue={description}
          disabled={!editable}
        />
        <small className="muted">태그는 설명 맨 끝에 해시태그로도 붙습니다.</small>
      </label>
      <label className="field">
        <span>태그</span>
        <input name="tags" maxLength={UPLOAD_TAGS_MAX} defaultValue={tags} placeholder="#shorts #하박 #랩" disabled={!editable} />
        <small className="muted">공백이나 쉼표로 나눕니다.</small>
      </label>
      <label className="choice small">
        <input type="checkbox" name="synthetic" defaultChecked={synthetic} disabled={!editable} />
        <span>&ldquo;변경되었거나 합성된 콘텐츠&rdquo; 표시 (AI 음원·AI 이미지를 썼으면 켜 두세요)</span>
      </label>
      {editable ? (
        <button type="submit" className="secondary" disabled={pending}>
          {pending ? "저장 중…" : "문구 저장"}
        </button>
      ) : null}
      {state.saved ? <p className="small">저장했습니다.</p> : null}
      {state.error ? <p className="error">{state.error}</p> : null}
    </form>
  );
}
