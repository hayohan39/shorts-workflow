// 채널 대표 캐릭터(DB 를 모르는 순수 규칙이라 화면·서버·Actions 가 같이 쓴다). 저장은 channels.ts.
// 참고 이미지를 채널 설정에서 올려 두면, 캐릭터를 "사용"으로 켠 채널의 AI 이미지 장면 중 Claude 가 캐릭터가
// 나온다고 표시한 장면을 참고 이미지 모델(예: Seedream 4.5 Edit)로 만든다. 꺼져 있거나 이미지가 없으면 지금처럼 만든다.

export const CHARACTER_NAME_MAX = 40;
export const CHARACTER_DESCRIPTION_MAX = 300;
export const CHARACTER_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export const CHARACTER_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
/** 참고 이미지 최대 장수. 첫 장이 대표(한 장만 받는 모델에는 대표만 보낸다). */
export const CHARACTER_IMAGES_MAX = 4;

export interface ChannelCharacter {
  /** 참고 이미지(공개 Blob), 첫 장이 대표. 없으면 빈 배열 */
  imageUrls: string[];
  name: string;
  /** 생김새·성격 설명(프롬프트에 같이 넣는다) */
  description: string;
  /** 장면 생성에 쓸지 */
  enabled: boolean;
}

/** 장면 생성에 실제로 쓸 캐릭터: 켜져 있고 이미지가 한 장 이상 있을 때만. */
export function activeCharacter(character: ChannelCharacter | null | undefined): ChannelCharacter | null {
  return character?.enabled && character.imageUrls.length ? character : null;
}

/** 모델에 보낼 참고 이미지: 여러 장 참고 모델이면 전부(최대 장수까지), 아니면 대표 한 장. */
export function referenceUrls(imageUrls: string[], multiRef: boolean): string[] {
  return multiRef ? imageUrls.slice(0, CHARACTER_IMAGES_MAX) : imageUrls.slice(0, 1);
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
