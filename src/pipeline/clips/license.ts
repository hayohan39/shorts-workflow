import type { ClipCandidate, ClipLicense, LicenseCode } from "@/pipeline/clips/types";

// 라이선스 판정. 영상은 편집(자막·자르기)해서 수익 채널에 올리므로
//   허용: 퍼블릭 도메인, CC0, CC BY, CC BY-SA, 소스 자체 라이선스(Pixabay·NASA, 어댑터가 직접 붙인다)
//   제외: 비영리(NC), 변경금지(ND), 판단할 수 없는 것
// 제외는 null 로 돌려준다. 확실하지 않으면 제외하는 쪽으로 판정한다.

type CcCode = Extract<LicenseCode, "pd" | "cc0" | "cc-by" | "cc-by-sa">;

const CC_NAMES: Record<CcCode, string> = {
  pd: "Public Domain",
  cc0: "CC0 1.0",
  "cc-by": "CC BY",
  "cc-by-sa": "CC BY-SA",
};

/**
 * creativecommons.org 주소나 "CC BY-SA 4.0" 같은 이름에서 라이선스를 판정한다.
 * Wikimedia(LicenseShortName·LicenseUrl), Internet Archive(licenseurl) 처럼 CC 표기를 쓰는 소스에 쓴다.
 */
export function classifyCreativeCommons(
  values: { name?: string | null; url?: string | null },
  raw: Record<string, unknown>,
): ClipLicense | null {
  const url = values.url?.trim() || null;
  const code = codeFromUrl(url) ?? codeFromName(values.name);
  if (!code) return null;
  return { code, name: displayName(code, values.name, url), url, raw };
}

function codeFromUrl(url: string | null): CcCode | null {
  if (!url) return null;
  const path = url.toLowerCase().replace(/^https?:\/\/(www\.)?/, "");
  if (!path.startsWith("creativecommons.org/")) return null;
  if (path.includes("/publicdomain/zero/")) return "cc0";
  // publicdomain/mark/ 와 옛 표기 licenses/publicdomain/(Internet Archive 에 많다)
  if (path.includes("/publicdomain/mark/") || path.includes("/licenses/publicdomain/")) return "pd";
  const kind = path.match(/\/licenses\/([a-z-]+)\//)?.[1];
  if (kind === "by") return "cc-by";
  if (kind === "by-sa") return "cc-by-sa";
  return null;
}

function codeFromName(name: string | null | undefined): CcCode | null {
  if (!name) return null;
  const text = name.toLowerCase().replace(/[_\s]+/g, " ").trim();
  if (/\bnc\b|non-?commercial|\bnd\b|no-?deriv/.test(text)) return null;
  if (/^cc0\b|^cc zero\b/.test(text)) return "cc0";
  if (/^(public domain|pd\b|pd-)/.test(text)) return "pd";
  if (/^cc by-sa\b|^cc-by-sa\b/.test(text)) return "cc-by-sa";
  if (/^cc by\b|^cc-by\b/.test(text)) return "cc-by";
  return null;
}

function displayName(code: CcCode, name: string | null | undefined, url: string | null): string {
  if (code === "pd" || code === "cc0") return CC_NAMES[code];
  const version = url?.match(/\/(\d\.\d)\b/)?.[1] ?? name?.match(/\b(\d\.\d)\b/)?.[1];
  return version ? `${CC_NAMES[code]} ${version}` : CC_NAMES[code];
}

/** 상업적 이용·편집이 되는 라이선스. DB 에도 같은 목록으로 체크 제약이 있다(migrations/…_add-clip-media.sql). */
export const COMMERCIAL_LICENSES: readonly LicenseCode[] = ["pexels", "pixabay", "nasa", "pd", "cc0", "cc-by", "cc-by-sa"];

/** NPS는 별도 권리 필드가 없으므로 명시적인 표기만 인정한다. */
export function isPublicDomainCredit(value: unknown): value is string {
  return typeof value === "string" &&
    /^(?:(?:nps|national park service)\s*[-/:,]\s*)?public domain\.?$/i.test(value.trim());
}

/**
 * 새로 모으고 고를 수 있는 소재인가. CC BY-SA 는 상업적 이용은 되지만 뺀다(2026-12-23): 잘라서 자막·움직임을 넣은 영상은
 * 같은 조건(BY-SA)으로 공개해야 한다고 볼 수 있는데, 유튜브에서 고를 수 있는 라이선스는 표준과 CC BY 뿐이다.
 * 이미 장면에 넣은 BY-SA 소재는 막지 않고 화면에서 알린다(isCommercialUse).
 */
export function isCollectable(clip: Pick<ClipCandidate, "source" | "license">): boolean {
  return clip.license.code !== "cc-by-sa" && isCommercialUse(clip);
}

/** 원본 응답에 라이선스 표기가 따로 있는 소스는 그 값도 다시 본다(iNaturalist 사진의 license_code). */
const RAW_LICENSE_CODES = new Set(["cc0", "cc-by", "cc-by-sa"]);

/**
 * 수익 채널에 써도 되는 소재인가. 어댑터가 이미 거르지만, 저장·채택·장면 넣기 전에 한 번 더 본다(이중 차단).
 * 판단할 수 없으면 쓰지 않는다.
 */
export function isCommercialUse(clip: Pick<ClipCandidate, "source" | "license">): boolean {
  if (!COMMERCIAL_LICENSES.includes(clip.license.code)) return false;
  if (/\bnc\b|non-?commercial|\bnd\b|no-?deriv|all rights reserved/i.test(clip.license.name)) return false;
  if (clip.source === "nps") return clip.license.code === "pd" && isPublicDomainCredit(clip.license.raw.credit);
  if (clip.source === "gbif" || clip.source === "europeana") {
    const url = clip.license.url;
    return !!url && url === clip.license.raw.license && clip.license.code === codeFromUrl(url) &&
      /^https?:\/\/(www\.)?creativecommons\.org\/(publicdomain\/(zero|mark)\/1\.0|licenses\/by\/([1-4]\.0|2\.5))\/?$/i.test(url);
  }
  if (clip.source === "openverse") {
    const raw = clip.license.raw;
    return raw.provider === "flickr" && typeof raw.license === "string" &&
      ["cc0", "by", "by-sa"].includes(raw.license) &&
      clip.license.code === (raw.license === "cc0" ? "cc0" : `cc-${raw.license}`) &&
      clip.license.code === codeFromUrl(clip.license.url);
  }
  if (clip.source === "inaturalist") {
    const raw = clip.license.raw.license_code;
    return typeof raw === "string" && RAW_LICENSE_CODES.has(raw.toLowerCase());
  }
  return true;
}
