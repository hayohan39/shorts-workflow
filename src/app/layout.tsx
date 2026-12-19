import type { Metadata } from "next";
import { project } from "@/lib/project";
// 글꼴: Pretendard(OFL). npm 패키지의 동적 부분 집합이라 화면에 쓰인 글자 묶음만 내려받는다.
// next/font/google 은 빌드 때 Google 에서 받아 와서 네트워크가 막힌 환경에서 빌드가 깨져 쓰지 않는다.
import "pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css";
import "./globals.css";

// 아이콘은 같은 폴더의 icon.svg·apple-icon.png·favicon.ico, 홈 화면 정보는 manifest.ts 가 정한다.
export const metadata: Metadata = {
  title: project.name,
  description: project.description,
  appleWebApp: { title: project.name, capable: true },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
