"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/**
 * 채널 화면의 하위 탭. ideas 가 null 이면 추천 탭이 없는 채널(생성형인데 카테고리 없음), 숫자는 새 기획안 수.
 * autopilot 은 자동 운전을 할 수 있는 채널인가(음악형 제외). ready 는 업로드 큐에서 날짜를 정해야 하는 영상 수.
 */
export function ChannelTabs({ slug, ideas, ready, autopilot }: { slug: string; ideas: number | null; ready: number; autopilot: boolean }) {
  const pathname = usePathname();
  const base = `/channels/${slug}`;
  const tabs = [
    { href: base, label: "쇼츠", badge: 0 },
    ...(ideas === null ? [] : [{ href: `${base}/ideas`, label: "추천", badge: ideas }]),
    ...(autopilot ? [{ href: `${base}/autopilot`, label: "자동 운전", badge: 0 }] : []),
    { href: `${base}/queue`, label: "업로드 큐", badge: ready },
    { href: `${base}/settings`, label: "채널 설정", badge: 0 },
  ];
  return (
    <nav className="subtabs" aria-label="채널 메뉴">
      {tabs.map((tab) => {
        const active = pathname === tab.href;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            className={active ? "subtab subtab-active" : "subtab"}
            aria-current={active ? "page" : undefined}
          >
            {tab.label}
            {tab.badge ? <span className="subtab-badge">{tab.badge}</span> : null}
          </Link>
        );
      })}
    </nav>
  );
}
