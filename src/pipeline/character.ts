// 채널 대표 캐릭터(DB 를 모르는 순수 규칙이라 화면·서버·Actions 가 같이 쓴다). 저장은 channels.ts.
// 참고 이미지를 채널 설정에서 올려 두면, 캐릭터를 "사용"으로 켠 채널의 AI 이미지 장면 중 Claude 가 캐릭터가
// 나온다고 표시한 장면에 참고 이미지를 함께 보낸다(Gemini 이미지 모델, 최대 3장). 꺼져 있거나 이미지가 없으면 글로만 만든다.

export const CHARACTER_NAME_MAX = 40;
export const CHARACTER_DESCRIPTION_MAX = 300;
export const CHARACTER_NOTES_MAX = 300;
export const CHARACTER_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export const CHARACTER_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
/** 참고 이미지 최대 장수. 첫 장이 대표. */
export const CHARACTER_IMAGES_MAX = 4;

export interface ChannelCharacter {
  /** 참고 이미지(공개 Blob), 첫 장이 대표. 없으면 빈 배열 */
  imageUrls: string[];
  name: string;
  /** 생김새·성격 설명(프롬프트에 같이 넣는다) */
  description: string;
  /** 그릴 때 지킬 표현 지침(예: 발톱·미세한 털 결은 그리지 않기). 캐릭터 장면 이미지 프롬프트 끝에 붙는다. 없으면 빈 문자열 */
  imageNotes: string;
  /** 장면 생성에 쓸지 */
  enabled: boolean;
}

/** 캐릭터 장면의 이미지 프롬프트: 표현 지침이 있으면 끝에 붙인다(이미지 모델이 꼭 지키게). */
export function characterPrompt(prompt: string, character: Pick<ChannelCharacter, "imageNotes">): string {
  const notes = character.imageNotes.trim();
  return notes ? `${prompt}\n\nCharacter drawing rules (must follow): ${notes}` : prompt;
}

/** 장면 생성에 실제로 쓸 캐릭터: 켜져 있고 이미지가 한 장 이상 있을 때만. */
export function activeCharacter(character: ChannelCharacter | null | undefined): ChannelCharacter | null {
  return character?.enabled && character.imageUrls.length ? character : null;
}

/** 브라우저가 올릴 Blob 경로: channels/<slug>/character-<이름>.<확장자> (뒤에 임의 문자가 붙는다). */
export function characterUploadPath(slug: string, fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  const ext =
    dot > 0
      ? fileName
          .slice(dot + 1)
          .toLowerCase()
          .replace(/[^a-z0-9]/g, "")
          .slice(0, 5)
      : "";
  const base = (dot > 0 ? fileName.slice(0, dot) : fileName)
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `channels/${slug}/character-${base || "image"}${ext ? `.${ext}` : ""}`;
}

/** 업로드 토큰을 줄 수 있는 경로인가. 채널 slug 를 돌려준다. */
export function parseCharacterUploadPath(pathname: string): string | null {
  const match = /^channels\/([a-z][a-z0-9-]{0,39})\/character-[A-Za-z0-9_-][A-Za-z0-9_.-]{0,59}$/.exec(pathname);
  return match ? match[1] : null;
}

/** 이 채널 폴더에 올라간 우리 Blob 스토어(공개)의 주소인가. */
export function isCharacterBlobUrl(url: string, slug: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return (
    parsed.protocol === "https:" &&
    parsed.hostname.endsWith(".public.blob.vercel-storage.com") &&
    parsed.pathname.startsWith(`/channels/${slug}/character-`) &&
    !parsed.search &&
    !parsed.hash
  );
}
