import Image from "next/image";
import Link from "next/link";
import { NavLinks } from "@/components/nav-links";
import { requireSession } from "@/lib/auth";
import { dispatchAvailability } from "@/lib/github";
import { project } from "@/lib/project";
import { channelLabel, listChannels } from "@/pipeline/channels";
import { logoutAction } from "./actions";

// 로그인 확인이 요청마다 일어나야 한다. 이 아래 화면은 전부 동적으로 렌더한다.
export const dynamic = "force-dynamic";

export default async function DashboardLayout({ children }: LayoutProps<"/">) {
  await requireSession();
  const availability = dispatchAvailability();
  const channels = await listChannels();

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <Link href="/" className="brand">
            <Image src="/icon.svg" alt="" width={28} height={28} className="brand-icon" unoptimized />
            <span>{project.name}</span>
          </Link>
          <NavLinks channels={channels.map((channel) => ({ slug: channel.slug, label: channelLabel(channel) }))} />
          <div className="topbar-side">
            {/* 작업(대본·장면·합성·업로드)을 GitHub Actions 에 맡길 수 있는가. 안 되면 아래 배너가 이유를 알린다. */}
            <span className={availability.ok ? "runner" : "runner runner-off"}>
              {availability.ok ? "실행 준비됨" : "실행 꺼짐"}
            </span>
            <form action={logoutAction}>
              <button type="submit" className="link small">
                로그아웃
              </button>
            </form>
          </div>
        </div>
      </header>
      {availability.ok ? null : <p className="banner">{availability.reason}</p>}
      <main>{children}</main>
    </>
  );
}
