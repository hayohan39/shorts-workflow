/** 우리 파일 저장소의 이 경로 아래 주소인가. 다른 곳의 주소를 저장하지 않게 한다. 예전 Vercel Blob 파일도 아직 DB 에 있어 함께 받는다. */
export function isStoredUrl(url: string, pathPrefix: string): boolean {
  if (!URL.canParse(url)) return false;
  const parsed = new URL(url);
  const publicUrl = process.env.R2_PUBLIC_URL;
  const ours = (publicUrl && URL.canParse(publicUrl) && parsed.host === new URL(publicUrl).host) || parsed.hostname.endsWith(".public.blob.vercel-storage.com");
  return parsed.protocol === "https:" && ours && parsed.pathname.startsWith(pathPrefix) && !parsed.search && !parsed.hash;
}
