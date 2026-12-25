import { query } from "@/lib/db";
import {
  CHARACTER_DESCRIPTION_MAX,
  CHARACTER_IMAGES_MAX,
  CHARACTER_NAME_MAX,
  CHARACTER_NOTES_MAX,
  isCharacterBlobUrl,
  type ChannelCharacter,
} from "@/pipeline/character";
import { isSubtitleFont, SUBTITLE_FONT } from "@/pipeline/compose/ass";
import type { Route } from "@/pipeline/episodes";
import { findVoice } from "@/pipeline/voices";
import { isLengthRange, isNarrationSpeed, isTargetSeconds, NARRATION_SPEED, type LengthRange } from "@/pipeline/script/schema";

/** 유튜브 채널. 에피소드는 하나의 채널에 속한다(migrations/…_add-channels.sql). */
export interface Channel {
  slug: string;
  name: string;
  emoji: string;
  /** 제작 방식(생성형 = ai, 편집형 = clips). 채널 특성이라 화면에서 바꾸지 않는다. 새 에피소드의 기본값이다. */
  route: Route;
  /** 새 에피소드의 기본 영상 길이(초). null 이면 자동(적정 길이에 맞게). 음악형에서는 Suno에 요청할 길이. */
  defaultSeconds: number | null;
  /** 영상 길이 범위(초): 최소·적정·최대. 자동 길이의 가이드와 고를 수 있는 길이가 여기서 나온다. */
  lengthRange: LengthRange;
  /** 자동 추천(매일 실행에서 주기마다). 돈이 드는 자동 실행이라 기본 꺼짐. */
  ideasAuto: boolean;
  /** 자동 추천 주기(일). */
  ideasEveryDays: number;
  /** 올릴 유튜브 채널 ID(UC…). 없으면 자동 업로드를 하지 않는다. */
  youtubeChannelId: string | null;
  /** 이 채널의 리프레시 토큰이 든 GitHub Secret 이름. */
  youtubeTokenSecret: string;
  /** 유튜브 설명란 끝에 붙이는 문구(고지). 비우면 붙이지 않는다. */
  descriptionFooter: string;
  /** 영상 위쪽에 계속 띄우는 짧은 고지. 비우면 띄우지 않는다. */
  videoNotice: string;
  /** 영상 자막 글씨 크기(px, 1080px 폭 기준. compose/ass.ts 의 SUBTITLE_FONT). */
  subtitleFont: number;
  /** 내레이션 배속 1.0~1.5(합성 때 적용, 대본 글자 수 기준에도 반영). 음악형은 쓰지 않는다. */
  narrationSpeed: number;
  /** 대표 캐릭터(참고 이미지). 장면 생성에 쓰는 규칙은 pipeline/character.ts */
  character: ChannelCharacter;
  /** 채널 목소리(voices.ts 의 id). null 이면 설정의 기본 목소리. 쇼츠에서 따로 고르면 그것을 쓴다. */
  voiceId: string | null;
  autopilot: AutopilotSettings;
  /** 트렌드에서 지켜보는 검색어(유튜브 인기 쇼츠·네이버 검색량, 최대 10개). 비우면 이 채널은 모으지 않는다. */
  trendKeywords: string[];
}

/** 자동 운전 설정(src/pipeline/autopilot). */
export interface AutopilotSettings {
  enabled: boolean;
  /** 며칠마다 한 편 */
  everyDays: number;
  /** 공개 시각(한국 시간, 0~23시) */
  hour: number;
  /** 이번 달 이 채널에 쓴 비용이 이만큼이면 쉰다(USD) */
  monthlyUsd: number;
  /** 마지막으로 저장한 시각. 이 뒤로 연달아 실패한 횟수를 센다 */
  resumedAt: Date;
}

interface ChannelRow {
  slug: string;
  name: string;
  emoji: string;
  route: Route;
  default_seconds: number | null;
  length_min: number;
  length_target: number;
  length_max: number;
  ideas_auto: boolean;
  ideas_every_days: number;
  youtube_channel_id: string | null;
  youtube_token_secret: string;
  description_footer: string;
  video_notice: string;
  subtitle_font: number;
  narration_speed: string;
  character_image_urls: string[];
  character_name: string;
  character_description: string;
  character_image_notes: string;
  character_enabled: boolean;
  voice_id: string | null;
  autopilot: boolean;
  autopilot_every_days: number;
  autopilot_hour: number;
  autopilot_monthly_usd: number;
  autopilot_resumed_at: Date;
  trend_keywords: string[];
}

const COLUMNS = `slug, name, emoji, route, default_seconds, length_min, length_target, length_max, ideas_auto, ideas_every_days, youtube_channel_id, youtube_token_secret,
  description_footer, video_notice, subtitle_font, narration_speed, character_image_urls, character_name, character_description, character_image_notes, character_enabled,
  voice_id, autopilot, autopilot_every_days, autopilot_hour, autopilot_monthly_usd, autopilot_resumed_at, trend_keywords`;

export const CHANNEL_NAME_MAX = 40;
export const DESCRIPTION_FOOTER_MAX = 300;
export const VIDEO_NOTICE_MAX = 30;
export const YOUTUBE_CHANNEL_ID_PATTERN = /^UC[A-Za-z0-9_-]{22}$/;

function toChannel(row: ChannelRow): Channel {
  return {
    slug: row.slug,
    name: row.name,
    emoji: row.emoji,
    route: row.route,
    defaultSeconds: row.default_seconds,
    lengthRange: { min: row.length_min, target: row.length_target, max: row.length_max },
    ideasAuto: row.ideas_auto,
    ideasEveryDays: row.ideas_every_days,
    youtubeChannelId: row.youtube_channel_id,
    youtubeTokenSecret: row.youtube_token_secret,
    descriptionFooter: row.description_footer,
    videoNotice: row.video_notice,
    subtitleFont: row.subtitle_font,
    narrationSpeed: Number(row.narration_speed),
    character: {
      imageUrls: row.character_image_urls,
      name: row.character_name,
      description: row.character_description,
      imageNotes: row.character_image_notes,
      enabled: row.character_enabled,
    },
    voiceId: row.voice_id,
    autopilot: {
      enabled: row.autopilot,
      everyDays: row.autopilot_every_days,
      hour: row.autopilot_hour,
      monthlyUsd: row.autopilot_monthly_usd,
      resumedAt: row.autopilot_resumed_at,
    },
    trendKeywords: row.trend_keywords,
  };
}

export function channelLabel(channel: Pick<Channel, "emoji" | "name">): string {
  return channel.emoji ? `${channel.emoji} ${channel.name}` : channel.name;
}

export async function listChannels(): Promise<Channel[]> {
  const rows = await query<ChannelRow>(`select ${COLUMNS} from channels order by position, slug`);
  return rows.map(toChannel);
}

export async function getChannel(slug: string): Promise<Channel | null> {
  const [row] = await query<ChannelRow>(`select ${COLUMNS} from channels where slug = $1`, [slug]);
  return row ? toChannel(row) : null;
}

type ComposeDefaults = Pick<Channel, "subtitleFont" | "narrationSpeed">;

function checkComposeDefaults(input: ComposeDefaults): void {
  if (!isSubtitleFont(input.subtitleFont)) {
    throw new RangeError(`자막 크기는 ${SUBTITLE_FONT.min}~${SUBTITLE_FONT.max}px(${SUBTITLE_FONT.step}px 단위)로 고르세요.`);
  }
  if (!isNarrationSpeed(input.narrationSpeed)) {
    throw new RangeError(`내레이션 배속은 ${NARRATION_SPEED.min}~${NARRATION_SPEED.max}배(0.1 단위)로 고르세요.`);
  }
}

/** 채널 설정 화면에서 바꾸는 값(제작 방식은 채널 특성이라 바꾸지 않는다). 잘못된 값이면 RangeError(화면에 그대로 보여 준다). */
export async function updateChannel(
  slug: string,
  input: {
    name: string;
    emoji: string;
    defaultSeconds: number | null;
    lengthRange: LengthRange;
    youtubeChannelId: string;
    descriptionFooter: string;
    videoNotice: string;
    subtitleFont: number;
    narrationSpeed: number;
  },
): Promise<Channel> {
  const name = input.name.trim();
  const emoji = input.emoji.trim();
  const youtubeChannelId = input.youtubeChannelId.trim();
  const descriptionFooter = input.descriptionFooter.trim();
  const videoNotice = input.videoNotice.trim();
  if (!name) throw new RangeError("채널 이름을 입력하세요.");
  if (name.length > CHANNEL_NAME_MAX) throw new RangeError(`채널 이름은 ${CHANNEL_NAME_MAX}자 이내로 입력하세요.`);
  if ([...emoji].length > 8) throw new RangeError("아이콘은 이모지 하나만 넣으세요.");
  const range = input.lengthRange;
  if (!isLengthRange(range)) {
    throw new RangeError("영상 길이는 20~55초(5초 단위)에서 최소 ≤ 적정 ≤ 최대가 되게 고르세요.");
  }
  if (
    input.defaultSeconds !== null &&
    (!isTargetSeconds(input.defaultSeconds) || input.defaultSeconds < range.min || input.defaultSeconds > range.max)
  ) {
    throw new RangeError(`기본 길이는 자동 또는 ${range.min}~${range.max}초(최소~최대) 안에서 고르세요.`);
  }
  if (descriptionFooter.length > DESCRIPTION_FOOTER_MAX)
    throw new RangeError(`설명란 끝 문구는 ${DESCRIPTION_FOOTER_MAX}자 이내로 입력하세요.`);
  if (videoNotice.length > VIDEO_NOTICE_MAX) throw new RangeError(`영상 고지 문구는 ${VIDEO_NOTICE_MAX}자 이내로 입력하세요.`);
  checkComposeDefaults(input);
  if (youtubeChannelId && !YOUTUBE_CHANNEL_ID_PATTERN.test(youtubeChannelId)) {
    throw new RangeError("유튜브 채널 ID 는 UC 로 시작하는 24자입니다(YouTube Studio → 설정 → 채널 → 고급 설정).");
  }
  const [row] = await query<ChannelRow>(
    `update channels set name = $2, emoji = $3, default_seconds = $4, youtube_channel_id = $5, description_footer = $6,
        video_notice = $7, subtitle_font = $8, narration_speed = $9, length_min = $10, length_target = $11, length_max = $12,
        updated_at = now()
      where slug = $1 returning ${COLUMNS}`,
    [slug, name, emoji, input.defaultSeconds, youtubeChannelId || null, descriptionFooter, videoNotice, input.subtitleFont, input.narrationSpeed, range.min, range.target, range.max],
  );
  if (!row) throw new RangeError("채널을 찾을 수 없습니다.");
  return toChannel(row);
}

export const IDEAS_EVERY_DAYS = [1, 2, 3, 4, 5, 6, 7] as const;

/** 자동 추천 켜기·끄기와 주기. */
export async function updateIdeaSettings(slug: string, input: { auto: boolean; everyDays: number }): Promise<Channel> {
  if (!IDEAS_EVERY_DAYS.includes(input.everyDays as (typeof IDEAS_EVERY_DAYS)[number])) {
    throw new RangeError("추천 주기는 1~7일 중에서 고르세요.");
  }
  const [row] = await query<ChannelRow>(
    `update channels set ideas_auto = $2, ideas_every_days = $3, updated_at = now() where slug = $1 returning ${COLUMNS}`,
    [slug, input.auto, input.everyDays],
  );
  if (!row) throw new RangeError("채널을 찾을 수 없습니다.");
  return toChannel(row);
}

/** 자동 운전 설정과 채널 목소리·자막 크기·배속. 저장하면 연달아 실패해 쉬던 것도 다시 시작한다. */
export async function updateAutopilot(
  slug: string,
  input: Omit<AutopilotSettings, "resumedAt"> & ComposeDefaults & { voiceId: string },
): Promise<Channel> {
  const between = (value: number, min: number, max: number) => Number.isInteger(value) && value >= min && value <= max;
  if (!between(input.everyDays, 1, 7)) throw new RangeError("주기는 1~7일 중에서 고르세요.");
  if (!between(input.hour, 0, 23)) throw new RangeError("공개 시각은 0~23시 중에서 고르세요.");
  if (!between(input.monthlyUsd, 1, 100)) throw new RangeError("월 한도는 $1~100 사이로 정하세요.");
  if (!findVoice(input.voiceId)) throw new RangeError("목록에 없는 목소리입니다.");
  checkComposeDefaults(input);
  const channel = await getChannel(slug);
  if (!channel) throw new RangeError("채널을 찾을 수 없습니다.");
  if (channel.route === "music") throw new RangeError("음악형 채널은 음원을 직접 올려야 해서 자동 운전을 할 수 없습니다.");
  if (input.enabled && !channel.youtubeChannelId) throw new RangeError("유튜브 채널 ID 를 채널 설정에 먼저 넣으세요.");
  const [row] = await query<ChannelRow>(
    `update channels set autopilot = $2, autopilot_every_days = $3, autopilot_hour = $4, autopilot_monthly_usd = $5,
        voice_id = $6, subtitle_font = $7, narration_speed = $8, autopilot_resumed_at = now(), updated_at = now()
      where slug = $1 returning ${COLUMNS}`,
    [slug, input.enabled, input.everyDays, input.hour, input.monthlyUsd, input.voiceId, input.subtitleFont, input.narrationSpeed],
  );
  return toChannel(row);
}

export const TREND_KEYWORDS_MAX = 10;
const TREND_KEYWORD_LENGTH = 20;

/** 트렌드에서 지켜볼 검색어(겹치는 것은 하나로). */
export async function updateTrendKeywords(slug: string, input: string[]): Promise<Channel> {
  const keywords = [...new Set(input.map((keyword) => keyword.trim()).filter(Boolean))];
  if (keywords.length > TREND_KEYWORDS_MAX) throw new RangeError(`검색어는 ${TREND_KEYWORDS_MAX}개까지 넣을 수 있습니다.`);
  const long = keywords.find((keyword) => keyword.length > TREND_KEYWORD_LENGTH);
  if (long) throw new RangeError(`"${long}" 이(가) 너무 깁니다. ${TREND_KEYWORD_LENGTH}자 이내로 줄이세요.`);
  const [row] = await query<ChannelRow>(`update channels set trend_keywords = $2, updated_at = now() where slug = $1 returning ${COLUMNS}`, [
    slug,
    keywords,
  ]);
  if (!row) throw new RangeError("채널을 찾을 수 없습니다.");
  return toChannel(row);
}

/** 대표 캐릭터의 이름·설명·사용 여부. 이미지 없이 켜도 되지만 장면 생성에는 이미지가 있을 때만 쓴다. */
export async function updateCharacter(
  slug: string,
  input: { name: string; description: string; imageNotes: string; enabled: boolean },
): Promise<Channel> {
  const name = input.name.trim();
  const description = input.description.trim();
  const imageNotes = input.imageNotes.trim();
  if (name.length > CHARACTER_NAME_MAX) throw new RangeError(`캐릭터 이름은 ${CHARACTER_NAME_MAX}자 이내로 입력하세요.`);
  if (description.length > CHARACTER_DESCRIPTION_MAX) {
    throw new RangeError(`캐릭터 설명은 ${CHARACTER_DESCRIPTION_MAX}자 이내로 입력하세요.`);
  }
  if (imageNotes.length > CHARACTER_NOTES_MAX) {
    throw new RangeError(`캐릭터 표현 지침은 ${CHARACTER_NOTES_MAX}자 이내로 입력하세요.`);
  }
  const [row] = await query<ChannelRow>(
    `update channels set character_name = $2, character_description = $3, character_enabled = $4,
        character_image_notes = $5, updated_at = now()
      where slug = $1 returning ${COLUMNS}`,
    [slug, name, description, input.enabled, imageNotes],
  );
  if (!row) throw new RangeError("채널을 찾을 수 없습니다.");
  return toChannel(row);
}

/**
 * 참고 이미지 바꾸기: add 는 맨 뒤에 붙이고(최대 장수까지, 이 채널 폴더의 Blob 만), remove 는 지우고,
 * primary 는 맨 앞(대표)으로 옮긴다. 잘못되면 RangeError(화면에 그대로 보여 준다).
 */
export async function changeCharacterImages(slug: string, op: "add" | "remove" | "primary", url: string): Promise<Channel> {
  if (!isCharacterBlobUrl(url, slug)) throw new RangeError("이미지 주소가 올바르지 않습니다. 다시 올리세요.");
  const channel = await getChannel(slug);
  if (!channel) throw new RangeError("채널을 찾을 수 없습니다.");
  const current = channel.character.imageUrls.filter((item) => item !== url);
  if (op === "add" && current.length >= CHARACTER_IMAGES_MAX) {
    throw new RangeError(`참고 이미지는 ${CHARACTER_IMAGES_MAX}장까지입니다. 하나를 지운 뒤 올리세요.`);
  }
  const next = op === "add" ? [...current, url] : op === "primary" ? [url, ...current] : current;
  const [row] = await query<ChannelRow>(
    `update channels set character_image_urls = $2, updated_at = now() where slug = $1 returning ${COLUMNS}`,
    [slug, next],
  );
  return toChannel(row);
}
