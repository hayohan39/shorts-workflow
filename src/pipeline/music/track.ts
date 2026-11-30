import type { PoolClient } from "pg";
import { query, transaction } from "@/lib/db";
import type { Episode } from "@/pipeline/episodes";
import { checkLyricLines, LYRICS_MAX, parseLyrics, type LyricLine } from "@/pipeline/music/lyrics";
import { canEditImages, canEditMusic, isMusicBlobUrl, MUSIC_MAX_SECONDS, MUSIC_MIN_SECONDS } from "@/pipeline/music/rules";
import type { ImagePlan } from "@/pipeline/music/scenes";
import { checkMusicUpload, type MusicUploadFields } from "@/pipeline/music/upload";
import { isBusy } from "@/pipeline/status";

// 음악형 에피소드의 음원 저장(migrations/…_add-music-channel.sql). 음원은 사용자가 대시보드에서 Vercel Blob 에 직접 올린다
// (api/music/upload). 규칙은 music/rules.ts.

const FILE_NAME_MAX = 200;

export interface MusicTrack {
  episodeId: number;
  audioUrl: string;
  fileName: string;
  durationSeconds: number;
  /** 붙여 넣은 가사 원문 */
  lyrics: string;
  /** 줄별 시각(가사 맞추기·직접 조정). 아직 없으면 null. 가사나 음원을 바꾸면 비운다. */
  lyricLines: LyricLine[] | null;
  /** 이미지 장면 구성. 아직 없거나 음원·구간·가사가 바뀌면 null. */
  imagePlan: ImagePlan | null;
  /** 화면에서 고친 유튜브 제목·설명·태그. 없으면 기본값(music/upload.ts). */
  uploadText: MusicUploadFields | null;
  /** "자동 만들기": 가사 맞추기가 끝나면 확정 → 이미지 → 합성을 이어서 한다(pipeline/chain.ts). */
  autoMake: boolean;
  updatedAt: Date;
}

interface TrackRow {
  episode_id: number;
  audio_url: string;
  file_name: string;
  duration_seconds: string;
  lyrics: string;
  lyric_lines: LyricLine[] | null;
  image_plan: ImagePlan | null;
  upload_text: MusicUploadFields | null;
  auto_make: boolean;
  updated_at: Date;
}

const COLUMNS =
  "episode_id, audio_url, file_name, duration_seconds, lyrics, lyric_lines, image_plan, upload_text, auto_make, updated_at";

function toTrack(row: TrackRow): MusicTrack {
  return {
    episodeId: row.episode_id,
    audioUrl: row.audio_url,
    fileName: row.file_name,
    durationSeconds: Number(row.duration_seconds),
    lyrics: row.lyrics,
    lyricLines: row.lyric_lines,
    imagePlan: row.image_plan,
    uploadText: row.upload_text,
    autoMake: row.auto_make,
    updatedAt: row.updated_at,
  };
}

export async function getMusicTrack(episodeId: number): Promise<MusicTrack | null> {
  const [row] = await query<TrackRow>(`select ${COLUMNS} from music_tracks where episode_id = $1`, [episodeId]);
  return row ? toTrack(row) : null;
}

/** 에피소드 행을 잠그고 음원을 고칠 수 있는지 본다. 안 되면 RangeError(화면에 그대로 보여 준다). */
async function lockEditable(client: PoolClient, episodeId: number): Promise<void> {
  const { rows } = await client.query<Pick<Episode, "route" | "status" | "step" | "stepState">>(
    `select route, status, step, step_state as "stepState" from episodes where id = $1 for update`,
    [episodeId],
  );
  if (!rows[0]) throw new RangeError("쇼츠를 찾을 수 없습니다.");
  if (rows[0].route !== "music") throw new RangeError("음악형 쇼츠가 아닙니다.");
  if (!canEditMusic(rows[0])) throw new RangeError("지금은 음원을 바꿀 수 없습니다.");
}

/** 올린 음원을 저장한다(바꾸면 가사 시각·이미지 구성은 비운다). 길이는 브라우저가 읽은 값이고, 합성할 때 파일에서 다시 잰다. */
export async function saveMusicTrack(
  episodeId: number,
  input: { audioUrl: string; fileName: string; durationSeconds: number },
): Promise<MusicTrack> {
  const fileName = input.fileName.trim().slice(0, FILE_NAME_MAX) || "음원";
  const duration = Math.round(input.durationSeconds * 100) / 100;
  if (!isMusicBlobUrl(input.audioUrl, episodeId)) throw new RangeError("음원 주소가 올바르지 않습니다. 다시 올리세요.");
  if (!Number.isFinite(duration) || duration < MUSIC_MIN_SECONDS) {
    throw new RangeError(`음원이 너무 짧습니다(${MUSIC_MIN_SECONDS}초 이상).`);
  }
  if (duration > MUSIC_MAX_SECONDS) {
    throw new RangeError(`음원 전체가 쇼츠가 되어 ${MUSIC_MAX_SECONDS / 60}분(유튜브 쇼츠 최대) 이내만 올릴 수 있습니다.`);
  }
  return transaction(async (client) => {
    await lockEditable(client, episodeId);
    const { rows } = await client.query<TrackRow>(
      `insert into music_tracks (episode_id, audio_url, file_name, duration_seconds, start_seconds) values ($1, $2, $3, $4, 0)
        on conflict (episode_id) do update set audio_url = excluded.audio_url, file_name = excluded.file_name,
          duration_seconds = excluded.duration_seconds, start_seconds = 0, lyric_lines = null, image_plan = null, updated_at = now()
        returning ${COLUMNS}`,
      [episodeId, input.audioUrl, fileName, duration],
    );
    return toTrack(rows[0]);
  });
}

/** 붙여 넣은 가사를 저장한다. 내용이 바뀌면 줄별 시각을 비운다(다시 맞춰야 한다). 잘못되면 RangeError. */
export async function saveLyrics(episodeId: number, input: string): Promise<MusicTrack> {
  const lyrics = input.replace(/\r\n/g, "\n").trim();
  if (lyrics.length > LYRICS_MAX) throw new RangeError(`가사는 ${LYRICS_MAX.toLocaleString("ko-KR")}자 이내로 넣으세요.`);
  if (!parseLyrics(lyrics).length) throw new RangeError("부르는 가사 줄이 없습니다. [Chorus] 같은 표시만 있으면 안 됩니다.");
  return transaction(async (client) => {
    await lockEditable(client, episodeId);
    const { rows } = await client.query<TrackRow>(
      `update music_tracks set lyrics = $2,
          lyric_lines = case when lyrics = $2 then lyric_lines else null end,
          image_plan = case when lyrics = $2 then image_plan else null end, updated_at = now()
        where episode_id = $1 returning ${COLUMNS}`,
      [episodeId, lyrics],
    );
    if (!rows[0]) throw new RangeError("음원을 먼저 올리세요.");
    return toTrack(rows[0]);
  });
}

/**
 * 줄별 시각을 저장한다. 가사 맞추기 단계(align, 단계가 도는 중이라 잠금 검사 없이)와 화면의 직접 조정이 쓴다.
 * 화면에서 고친 값은 checkLyricLines 로 검사한다.
 */
export async function saveLyricLines(
  episodeId: number,
  lines: LyricLine[],
  options: { manual?: boolean } = {},
): Promise<MusicTrack> {
  return transaction(async (client) => {
    if (options.manual) await lockEditable(client, episodeId);
    const { rows: current } = await client.query<TrackRow>(
      `select ${COLUMNS} from music_tracks where episode_id = $1 for update`,
      [episodeId],
    );
    if (!current[0]) throw new RangeError("음원을 먼저 올리세요.");
    const track = toTrack(current[0]);
    const checked = checkLyricLines(lines, parseLyrics(track.lyrics), track.durationSeconds);
    const { rows } = await client.query<TrackRow>(
      `update music_tracks set lyric_lines = $2::jsonb, image_plan = null, updated_at = now() where episode_id = $1 returning ${COLUMNS}`,
      [episodeId, JSON.stringify(checked)],
    );
    return toTrack(rows[0]);
  });
}

/** 이미지 장면을 고칠 수 있는지 행을 잠그고 본다. */
async function lockImages(client: PoolClient, episodeId: number): Promise<void> {
  const { rows } = await client.query<Pick<Episode, "route" | "status" | "step" | "stepState">>(
    `select route, status, step, step_state as "stepState" from episodes where id = $1 for update`,
    [episodeId],
  );
  if (!rows[0]) throw new RangeError("쇼츠를 찾을 수 없습니다.");
  if (!canEditImages(rows[0]))
    throw new RangeError("지금은 이미지를 바꿀 수 없습니다(가사 확정 뒤, 진행 중인 단계가 없을 때만).");
}

/** 가사 확정: 줄 시각이 있으면 대기 → 이미지 단계(approved). 음원·가사는 다시 고치기 전까지 바뀌지 않는다. */
export async function confirmLyrics(episodeId: number): Promise<void> {
  await transaction(async (client) => {
    await lockEditable(client, episodeId);
    const { rows } = await client.query<{ lines: number }>(
      "select coalesce(jsonb_array_length(lyric_lines), 0) as lines from music_tracks where episode_id = $1",
      [episodeId],
    );
    if (!rows[0]?.lines) throw new RangeError("가사 줄 시각이 없습니다. 자동 맞추기를 먼저 하세요.");
    await client.query("update episodes set status = 'approved', error = null, updated_at = now() where id = $1", [episodeId]);
  });
}

/** 음원·가사 다시 고치기: 이미지 단계에서 대기로 돌아간다. 이미 만든 이미지는 남고, 가사·구간을 바꾸면 구성을 새로 짠다. */
export async function reopenMusic(episodeId: number): Promise<void> {
  await transaction(async (client) => {
    await lockImages(client, episodeId);
    await client.query("update episodes set status = 'queued', error = null, updated_at = now() where id = $1", [episodeId]);
  });
}

/** 이미지 만들기 단계가 짠 구성을 저장한다. */
export async function saveImagePlan(episodeId: number, plan: ImagePlan): Promise<void> {
  await query("update music_tracks set image_plan = $2::jsonb, updated_at = now() where episode_id = $1", [
    episodeId,
    JSON.stringify(plan),
  ]);
}

/** 지금 이미지를 "다시 만들기" 로 밀어낸다(크레딧 기록은 남는다). 다음 이미지 만들기에서 그 장면만 새로 만든다. */
async function replaceCurrent(client: PoolClient, episodeId: number, sceneNo: number, planVersion: number): Promise<void> {
  await client.query(
    `update assets set meta = meta || '{"replaced": true}'::jsonb
      where episode_id = $1 and kind = 'image' and scene_no = $2 and meta->>'planVersion' = $3::text
        and coalesce((meta->>'replaced')::boolean, false) = false`,
    [episodeId, sceneNo, planVersion],
  );
}

async function lockedPlan(client: PoolClient, episodeId: number): Promise<ImagePlan> {
  await lockImages(client, episodeId);
  const { rows } = await client.query<{ image_plan: ImagePlan | null }>(
    "select image_plan from music_tracks where episode_id = $1 for update",
    [episodeId],
  );
  if (!rows[0]?.image_plan) throw new RangeError("이미지 구성이 없습니다. 이미지 만들기를 먼저 하세요.");
  return rows[0].image_plan;
}

export const SCENE_PROMPT_MAX = 1000;

/**
 * 구성의 공통 스타일·장면 프롬프트를 고친다. regenerate 에 넣은 장면은 지금 이미지를 밀어내 다음 이미지 만들기에서 새로 만든다.
 */
export async function updateImagePlanText(
  episodeId: number,
  input: { style: string; prompts: Record<number, string>; regenerate: number[] },
): Promise<void> {
  const style = input.style.trim();
  if (style.length > SCENE_PROMPT_MAX) throw new RangeError(`스타일은 ${SCENE_PROMPT_MAX}자 이내로 입력하세요.`);
  await transaction(async (client) => {
    const plan = await lockedPlan(client, episodeId);
    const scenes = plan.scenes.map((scene) => {
      const prompt = (input.prompts[scene.no] ?? scene.prompt).trim();
      if (!prompt) throw new RangeError(`${scene.no}번 장면 프롬프트를 입력하세요.`);
      if (prompt.length > SCENE_PROMPT_MAX)
        throw new RangeError(`${scene.no}번 장면 프롬프트는 ${SCENE_PROMPT_MAX}자 이내로 입력하세요.`);
      return { ...scene, prompt };
    });
    await client.query("update music_tracks set image_plan = $2::jsonb, updated_at = now() where episode_id = $1", [
      episodeId,
      JSON.stringify({ ...plan, style, scenes } satisfies ImagePlan),
    ]);
    for (const no of new Set(input.regenerate)) {
      if (!plan.scenes.some((scene) => scene.no === no)) throw new RangeError("장면을 찾을 수 없습니다.");
      await replaceCurrent(client, episodeId, no, plan.version);
    }
  });
}

/** 구성 다시 짜기: 장면 나누기·프롬프트를 새로 한다(다음 이미지 만들기에서). */
export async function clearImagePlan(episodeId: number): Promise<void> {
  await transaction(async (client) => {
    await lockedPlan(client, episodeId);
    await client.query("update music_tracks set image_plan = null, updated_at = now() where episode_id = $1", [episodeId]);
  });
}

/** 직접 올린 이미지를 그 장면 이미지로 쓴다(크레딧 없음). 주소는 이 쇼츠 폴더의 Blob 것만. */
export async function saveUploadedSceneImage(episodeId: number, sceneNo: number, url: string): Promise<void> {
  if (!isMusicBlobUrl(url, episodeId)) throw new RangeError("이미지 주소가 올바르지 않습니다. 다시 올리세요.");
  await transaction(async (client) => {
    const plan = await lockedPlan(client, episodeId);
    if (!plan.scenes.some((scene) => scene.no === sceneNo)) throw new RangeError("장면을 찾을 수 없습니다.");
    await replaceCurrent(client, episodeId, sceneNo, plan.version);
    await client.query(
      `insert into assets (episode_id, scene_no, kind, model, credits, url, status, meta)
        values ($1, $2, 'image', null, 0, $3, 'done', $4::jsonb)`,
      [episodeId, sceneNo, url, JSON.stringify({ planVersion: plan.version, uploaded: true })],
    );
  });
}

/** 유튜브 제목·설명·태그를 저장한다. 올리기 전(업로드 대기까지), 도는 작업이 없을 때만. 잘못되면 RangeError. */
export async function saveMusicUploadText(episodeId: number, input: MusicUploadFields): Promise<void> {
  const fields = checkMusicUpload(input);
  await transaction(async (client) => {
    const { rows } = await client.query<Pick<Episode, "route" | "status" | "step" | "stepState"> & { videoId: string | null }>(
      `select route, status, step, step_state as "stepState", youtube_video_id as "videoId" from episodes where id = $1 for update`,
      [episodeId],
    );
    const episode = rows[0];
    if (!episode || episode.route !== "music") throw new RangeError("음악형 쇼츠를 찾을 수 없습니다.");
    if (episode.videoId || episode.status === "uploaded")
      throw new RangeError("이미 올린 쇼츠입니다. 문구는 YouTube Studio 에서 고치세요.");
    if (isBusy(episode)) throw new RangeError("진행 중인 단계가 끝난 뒤에 저장하세요.");
    const { rowCount } = await client.query(
      "update music_tracks set upload_text = $2, updated_at = now() where episode_id = $1",
      [episodeId, JSON.stringify(fields)],
    );
    if (!rowCount) throw new RangeError("음원을 먼저 올리세요.");
  });
}

/** "자동 만들기" 표시를 켜거나 끈다. */
export async function setAutoMake(episodeId: number, on: boolean): Promise<void> {
  await query("update music_tracks set auto_make = $2 where episode_id = $1", [episodeId, on]);
}
