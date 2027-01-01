/**
 * 브라우저에서 파일 저장소로 바로 올리고 저장된 주소를 돌려준다. endpoint 는 올릴 주소를 만들어 주는 우리 API.
 * 진행률을 보여 주려고 fetch 대신 XMLHttpRequest 를 쓴다.
 */
export async function uploadFile(endpoint: string, pathname: string, file: File, onProgress: (percentage: number) => void): Promise<string> {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ pathname, contentType: file.type, size: file.size }),
  });
  const signed = (await response.json().catch(() => ({}))) as { uploadUrl?: string; url?: string; error?: string };
  if (!response.ok || !signed.uploadUrl || !signed.url) throw new Error(signed.error ?? "업로드를 준비하지 못했습니다.");
  const { uploadUrl, url } = signed;
  await new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", uploadUrl);
    request.setRequestHeader("content-type", file.type);
    request.upload.onprogress = (event) => event.lengthComputable && onProgress(Math.round((event.loaded / event.total) * 100));
    request.onload = () => (request.status < 300 ? resolve() : reject(new Error(`파일을 올리지 못했습니다(${request.status}).`)));
    request.onerror = () => reject(new Error("파일을 올리지 못했습니다. 인터넷 연결과 저장소(R2)의 CORS 설정을 확인하세요."));
    request.send(file);
  });
  return url;
}
