import { UPLOAD_DESCRIPTION_MAX, UPLOAD_TAGS_MAX, UPLOAD_TITLE_MAX } from "@/pipeline/music/rules";
import { finishUploadText, type UploadText } from "@/pipeline/youtube/metadata";

// 하박 유튜브 업로드 문구 규칙(DB 를 부르지 않는다. 화면(서버)·업로드 단계가 같이 쓴다. 입력 한도는 music/rules.ts).
// 화면에서 고친 값(music_tracks.upload_text)이 없으면 Claude 가 지은 곡 제목·컨셉 + 채널 설명 끝문구로 채운다.
// AI 음원(Suno)·AI 이미지로 만든 영상이라 "변경되었거나 합성된 콘텐츠" 는 기본으로 켠다.

/** YouTube 카테고리: 음악 */
export const MUSIC_CATEGORY_ID = "10";
const DEFAULT_TAGS = "#shorts";

/** 화면에서 고치는 값. tags 는 적은 그대로(공백·쉼표로 나눔). */
export interface MusicUploadFields {
  title: string;
  description: string;
  tags: string;
  synthetic: boolean;
}

export function defaultMusicUpload(episode: { topic: string; outline: string }, descriptionFooter = ""): MusicUploadFields {
  return {
    title: episode.topic.trim(),
    description: [episode.outline.trim(), descriptionFooter.trim()].filter(Boolean).join("\n\n"),
    tags: DEFAULT_TAGS,
    synthetic: true,
  };
}

/** "#shorts, 하박 #랩" → ["shorts", "하박", "랩"] */
export function parseTags(text: string): string[] {
  return text
    .split(/[\s,]+/)
    .map((tag) => tag.replace(/^#+/, "").trim())
    .filter(Boolean);
}

/** 화면 입력 검사. 잘못되면 RangeError(화면에 그대로 보여 준다). */
export function checkMusicUpload(input: MusicUploadFields): MusicUploadFields {
  const title = input.title.trim();
  const description = input.description.replace(/\r\n/g, "\n").trim();
  const tags = input.tags.trim();
  if (!title) throw new RangeError("제목을 적으세요.");
  if ([...title].length > UPLOAD_TITLE_MAX) throw new RangeError(`제목은 ${UPLOAD_TITLE_MAX}자 이내로 적으세요.`);
  if (/[<>]/.test(title + description + tags)) throw new RangeError("유튜브는 < > 를 쓸 수 없습니다.");
  if ([...description].length > UPLOAD_DESCRIPTION_MAX) {
    throw new RangeError(`설명은 ${UPLOAD_DESCRIPTION_MAX.toLocaleString("ko-KR")}자 이내로 적으세요.`);
  }
  if ([...tags].length > UPLOAD_TAGS_MAX) throw new RangeError(`태그는 모두 합쳐 ${UPLOAD_TAGS_MAX}자 이내로 적으세요.`);
  return { title, description, tags, synthetic: Boolean(input.synthetic) };
}

/** 저장된 값(없으면 기본값)과 채널 끝문구로 정한 이 쇼츠의 업로드 문구 입력값. */
export function musicUploadFields(
  track: { uploadText: MusicUploadFields | null },
  episode: { topic: string; outline: string },
  descriptionFooter = "",
): MusicUploadFields {
  return track.uploadText ?? defaultMusicUpload(episode, descriptionFooter);
}

/** 올릴 제목·설명·태그(YouTube 규칙에 맞춤). */
export function musicUploadText(fields: MusicUploadFields): UploadText {
  return finishUploadText({
    title: fields.title,
    description: fields.description,
    tags: parseTags(fields.tags),
    synthetic: fields.synthetic,
  });
}
