import { isDue, nextSlot } from "@/pipeline/autopilot/schedule";
import { lastPublishAt, pausedReason, spentThisMonth } from "@/pipeline/autopilot/store";
import { listChannels, type Channel } from "@/pipeline/channels";

// 자동 운전: 어느 채널을 언제 공개분으로 만들지. 화면도 같이 쓰므로 제작 코드(run.ts)를 불러오지 않는다.

export interface PlanItem {
  channel: string;
  make: boolean;
  reason: string;
}

/** 이 채널의 다음 공개 시각. */
export async function slotFor(channel: Channel, now: number): Promise<Date> {
  return nextSlot(await lastPublishAt(channel.slug), channel.autopilot.everyDays, channel.autopilot.hour, now);
}

/** 지금 만들 채널. only 를 주면(지금 한 편 만들기) 그 채널을 켜짐·시기와 관계없이 만들고, 월 한도만 지킨다. */
export async function planAutopilot(only: string | null, now = Date.now()): Promise<PlanItem[]> {
  const channels = (await listChannels()).filter((channel) => (only ? channel.slug === only : channel.autopilot.enabled));
  return Promise.all(
    channels.map(async (channel) => {
      const item = (make: boolean, reason: string) => ({ channel: channel.slug, make, reason });
      if (channel.route === "music") return item(false, "음악형은 자동 운전을 하지 않습니다.");
      if (!channel.youtubeChannelId) return item(false, "유튜브 채널 ID 가 없습니다.");
      if (only) {
        const spent = await spentThisMonth(channel.slug);
        return spent >= channel.autopilot.monthlyUsd
          ? item(false, `이번 달 비용 $${spent.toFixed(2)} 가 한도 $${channel.autopilot.monthlyUsd} 에 닿았습니다.`)
          : item(true, "직접 요청");
      }
      const paused = await pausedReason(channel.slug, channel.autopilot);
      if (paused) return item(false, paused);
      const slot = await slotFor(channel, now);
      return isDue(slot, now) ? item(true, `${slot.toISOString()} 공개분`) : item(false, `다음 공개는 ${slot.toISOString()} 이라 아직 이릅니다.`);
    }),
  );
}
