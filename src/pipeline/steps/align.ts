import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import Anthropic from "@anthropic-ai/sdk";
import { setEpisodeTitle, type Episode } from "@/pipeline/episodes";
import { alignLyrics, parseLyrics, type Transcript } from "@/pipeline/music/lyrics";
import { musicGuidance } from "@/pipeline/music/guidance";
import { writeSongTitle } from "@/pipeline/music/title";
import { getMusicTrack, saveLyricLines } from "@/pipeline/music/track";
import { readAnthropicKey } from "@/pipeline/providers/anthropic";
import { createSender, type SendMessage } from "@/pipeline/script/generate";
import { DEFAULT_ASSIST_MODEL } from "@/pipeline/script/model";
import { getSettings } from "@/pipeline/settings";
import { meterClaude } from "@/pipeline/usage";

// 가사 맞추기(align, 하박 음악형). 유료 API 를 쓰지 않는다(GitHub Actions 안에서 오픈소스로).
//   음원 내려받기 → scripts/align/transcribe.py(Demucs 보컬 분리 + faster-whisper 받아쓰기 + 보컬 시작 시각)
//   → music/lyrics.ts 로 붙여 넣은 가사 줄마다 시작·끝 → music_tracks.lyric_lines. 어긋난 줄은 화면에서 직접 고친다.
//   끝에 Claude 가 가사를 보고 곡 제목·컨셉을 짓는다(1회, $0.01 미만). 실패해도 가사 맞추기는 성공으로 둔다.

const run = promisify(execFile);
/** 3~4분 곡도 CPU 로 보통 3~6분. 그보다 훨씬 길면 멈춘 것으로 본다. */
const TRANSCRIBE_TIMEOUT_MS = 25 * 60 * 1000;

export interface AlignDeps {
  /** 음원·가사 파일로 받아쓰기 결과(JSON 파일)를 만든다. 테스트에서 바꿔 끼운다. */
  transcribe: (files: { audio: string; lyrics: string; out: string }) => Promise<void>;
  fetchImpl?: typeof fetch;
  /** 제목·컨셉을 지을 Claude. 없으면 키로 만든다(키가 없으면 제목 짓기만 건너뛴다). */
  send?: SendMessage;
}

export function defaultAlignDeps(env: Record<string, string | undefined> = process.env): AlignDeps {
  return {
    transcribe: async ({ audio, lyrics, out }) => {
      const script = path.join(process.cwd(), "scripts", "align", "transcribe.py");
      const args = [script, "--audio", audio, "--lyrics", lyrics, "--out", out];
      if (env.ALIGN_MODEL) args.push("--model", env.ALIGN_MODEL);
      try {
        await run(env.ALIGN_PYTHON || "python3", args, { timeout: TRANSCRIBE_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 });
      } catch (error) {
        const stderr = String((error as { stderr?: string }).stderr ?? "").trim();
        throw new Error(`받아쓰기에 실패했습니다: ${stderr.split("\n").slice(-3).join(" / ") || String(error)}`);
      }
    },
  };
}

function readTranscript(raw: unknown): Transcript {
  const value = raw as Partial<Transcript>;
  if (!Array.isArray(value.words) || !Array.isArray(value.onsets) || typeof value.duration !== "number") {
    throw new Error("받아쓰기 결과 형식이 올바르지 않습니다.");
  }
  return { words: value.words, onsets: value.onsets, duration: value.duration };
}

export async function runAlignStep(
  episode: Episode,
  options: { progress?: (text: string) => Promise<void>; deps?: AlignDeps } = {},
): Promise<{ matched: number; total: number }> {
  const progress = options.progress ?? (async () => {});
  const deps = options.deps ?? defaultAlignDeps();
  const track = await getMusicTrack(episode.id);
  if (!track) throw new Error("음원이 없습니다. 음원을 먼저 올리세요.");
  const lines = parseLyrics(track.lyrics);
  if (!lines.length) throw new Error("가사가 없습니다. 가사를 먼저 붙여 넣으세요.");

  const dir = await mkdtemp(path.join(os.tmpdir(), `align-${episode.id}-`));
  try {
    await progress("음원 내려받는 중");
    const response = await (deps.fetchImpl ?? fetch)(track.audioUrl);
    if (!response.ok) throw new Error(`음원을 내려받지 못했습니다(HTTP ${response.status}).`);
    const files = { audio: path.join(dir, "song"), lyrics: path.join(dir, "lyrics.txt"), out: path.join(dir, "words.json") };
    await writeFile(files.audio, Buffer.from(await response.arrayBuffer()));
    await writeFile(files.lyrics, track.lyrics, "utf8");

    await progress("보컬 분리·받아쓰기 중 (곡 길이에 따라 3~6분)");
    await deps.transcribe(files);
    const transcript = readTranscript(JSON.parse(await readFile(files.out, "utf8")));
    if (!transcript.words.length) throw new Error("곡에서 가사를 알아듣지 못했습니다. 보컬이 있는 음원인지 확인하세요.");

    const aligned = alignLyrics(lines, transcript);
    await saveLyricLines(episode.id, aligned);
    const matched = aligned.filter((line) => line.source === "matched").length;
    await progress(`가사 ${lines.length}줄 중 ${matched}줄을 소리에서 찾음 · 제목 짓는 중`);
    const titled = await nameSong(episode, track, deps);
    await progress(`가사 ${lines.length}줄 중 ${matched}줄을 소리에서 찾음${titled ? ` · 제목 "${titled}"` : ""}`);
    return { matched, total: lines.length };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** 가사로 곡 제목·컨셉을 짓는다. 실패하면 로그만 남기고 null(가사 맞추기는 그대로 성공). */
async function nameSong(
  episode: Episode,
  track: { lyrics: string; fileName: string; durationSeconds: number },
  deps: AlignDeps,
): Promise<string | null> {
  try {
    const send = meterClaude(deps.send ?? createSender(new Anthropic({ apiKey: readAnthropicKey() })), {
      kind: "music_title",
      episodeId: episode.id,
      channel: episode.channel,
    });
    const model = (await getSettings()).assistModel || DEFAULT_ASSIST_MODEL;
    const song = await writeSongTitle({ ...track, ...(await musicGuidance(episode)) }, { model, send });
    await setEpisodeTitle(episode.id, song.title, song.concept);
    console.log(`제목 짓기: ${song.model}, $${song.costUsd ?? "?"}`);
    return song.title;
  } catch (error) {
    console.log("제목 짓기 실패(가사 맞추기는 성공):", error instanceof Error ? error.message : String(error));
    return null;
  }
}
