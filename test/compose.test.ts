import { execFile, execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assTime, buildAss, buildCues, captionGroups, captionLines, highlightNumbers, lineMaxFor, splitLines } from "@/pipeline/compose/ass";
import { buildFfmpegArgs, checkOutput, GENTLE_ZOOM, KEN_BURNS_ZOOM, kenBurns, MAX_SLOWDOWN, slowdownFor } from "@/pipeline/compose/ffmpeg";
import { MIN_SCENE_SECONDS, planTimeline, TAIL_SECONDS } from "@/pipeline/compose/timeline";
import { createMigratedSchema, testDatabaseUrl } from "./helpers/db";
import { validSubmission } from "./helpers/script";

const scenes = validSubmission().scenes;

describe("타임라인", () => {
  it("내레이션 길이를 장면별 글자 수 비율로 나누고, 마지막 장면에 여유를 둔다", () => {
    const timeline = planTimeline(scenes, 20);
    const speech = timeline.scenes.reduce((sum, scene) => sum + scene.speech, 0);
    expect(speech).toBeCloseTo(20, 1);
    expect(timeline.total).toBeCloseTo(20 + TAIL_SECONDS, 1);
    // 장면은 빈틈 없이 이어진다.
    timeline.scenes.slice(1).forEach((scene, i) => {
      const prev = timeline.scenes[i];
      expect(scene.start).toBeCloseTo(prev.start + prev.duration, 2);
    });
    // 글자가 많은 4번 장면이 1번보다 길다.
    expect(timeline.scenes[3].speech).toBeGreaterThan(timeline.scenes[0].speech);
  });

  it("아주 짧은 장면도 최소 길이를 보장하고, 길이를 모르면 실패한다", () => {
    const short = planTimeline([{ no: 1, kind: "video", narration: "네." }, ...scenes.slice(1)], 10);
    expect(short.scenes[0].speech).toBe(MIN_SCENE_SECONDS);
    expect(() => planTimeline(scenes, 0)).toThrow("내레이션 길이");
  });
});

describe("자막(ASS)", () => {
  it("시간 형식·숫자 강조·제어 문자", () => {
    expect(assTime(0)).toBe("0:00:00.00");
    expect(assTime(65.237)).toBe("0:01:05.24");
    expect(highlightNumbers("2014년 완치율 37%")).toBe("{\\c&H0000FFFF&}2014년{\\r} 완치율 {\\c&H0000FFFF&}37%{\\r}");
    expect(highlightNumbers("{굵게}")).toBe("｛굵게｝");
  });

  it("문장·줄 길이로 나누고, 두 줄씩 묶은 자막이 장면 안에서 이어진다", () => {
    expect(splitLines("첫 문장입니다. 둘째 문장은 조금 더 길어서 한 줄을 넘어갑니다.", 12)).toEqual([
      "첫 문장입니다.",
      "둘째 문장은 조금 더",
      "길어서 한 줄을",
      "넘어갑니다.",
    ]);
    const timeline = planTimeline(scenes, 20);
    const cues = buildCues(timeline);
    for (const scene of timeline.scenes) {
      const own = cues.filter((cue) => cue.start >= scene.start - 1e-6 && cue.start < scene.start + scene.duration);
      expect(own.length).toBeGreaterThan(0);
      expect(own[0].start).toBeCloseTo(scene.start, 3);
      expect(own.at(-1)!.end).toBeCloseTo(scene.start + scene.duration, 3);
      own.forEach((cue) => expect(cue.lines.length).toBeLessThanOrEqual(2));
    }
  });

  it("자막은 한국어 끝맺음에 맞춰: 문장이 끝나면 자막도 끝나고, 긴 문장은 쉼표·연결어미에서 끊고, 짧은 꼬리를 남기지 않는다", () => {
    const show = (text: string, lineMax = 16) => captionGroups(text, lineMax).map((lines) => lines.join(" / "));
    // 예전에는 "…누구나 / 한 번쯤 있죠." 로 문장 끝이 다음 자막으로 넘어갔다.
    expect(show("물기를 빨리 없애려고 얼굴을 세게 문지르는 습관, 누구나 한 번쯤 있죠.")).toEqual([
      "물기를 빨리 없애려고 / 얼굴을 세게 문지르는 습관,",
      "누구나 한 번쯤 있죠.",
    ]);
    // 두 문장을 한 자막에 섞지 않는다(예전: "구멍을 냈어요. / 구멍은 타원형이 됐고, 긴").
    const two = show("19세기 중반 오스트리아 해부학자 랑거는 피부에 둥근 구멍을 냈어요. 구멍은 타원형이 됐고, 긴 쪽이 결의 방향이었죠.");
    expect(two.filter((cue) => /[.?!]\s/.test(cue.replace(/ \/ /g, " ")))).toEqual([]);
    expect(two.at(-1)).toBe("구멍은 타원형이 됐고, / 긴 쪽이 결의 방향이었죠.");
    // 긴 문장은 쉼표·연결어미 뒤에서
    expect(show("그래서 깨끗한 수건으로 얼굴을 톡톡 눌러 말리고, 촉촉할 때 보습제를 바르면 수분 유지에 도움이 될 수 있어요.")).toEqual([
      "그래서 깨끗한 수건으로 / 얼굴을 톡톡 눌러 말리고,",
      "촉촉할 때 보습제를 바르면",
      "수분 유지에 도움이 / 될 수 있어요.",
    ]);
    // 줄은 고르게, 한 줄이 lineMax 를 넘지 않는다. 짧은 문장은 한 자막.
    for (const cue of captionGroups("알부틴은 멜라닌 생성 효소를 막아 색소 침착을 줄이는 미백 성분이에요. 새끼 밥은 엄마만 줄까요?", 16)) {
      expect(cue.length).toBeLessThanOrEqual(2);
      cue.forEach((line) => expect([...line].length).toBeLessThanOrEqual(16));
    }
    expect(show("새끼 밥은 엄마만 줄까요?")).toEqual(["새끼 밥은 엄마만 줄까요?"]);
    expect(show("새끼 밥은 엄마만 줄까요?", 10)).toEqual(["새끼 밥은 / 엄마만 줄까요?"]);
    // 가사 한 줄: 고르게 두 줄(줄 길이를 넘으면)
    expect(captionLines("가나다라마바사아자차 카타파하가나다라마바", 16)).toEqual(["가나다라마바사아자차", "카타파하가나다라마바"]);
  });

  it("채널 고지가 있으면 처음부터 끝까지 깔리고, 없으면 띄우지 않는다", () => {
    const timeline = planTimeline(scenes, 20);
    const notice = "※ 의학적 조언이 아닙니다";
    const ass = buildAss(timeline, notice);
    expect(ass).toContain("PlayResX: 1080");
    expect(ass).toContain(`Dialogue: 1,0:00:00.00,${assTime(timeline.total)},Notice,,0,0,0,,${notice}`);
    expect(ass).toContain("\\N");
    expect(buildAss(timeline, "")).not.toContain(",Notice,,");
  });

  it("채널 자막 크기: 기본 72px·한 줄 16자, 글씨가 작으면 한 줄에 더 넣는다(반비례)", () => {
    const timeline = planTimeline(scenes, 20);
    expect(buildAss(timeline)).toContain("Style: Caption,Noto Sans CJK KR,72,");
    expect(buildAss(timeline, "", 58)).toContain("Style: Caption,Noto Sans CJK KR,58,");
    expect([44, 56, 64, 72, 88].map(lineMaxFor)).toEqual([26, 20, 18, 16, 13]);
    const longest = (cues: ReturnType<typeof buildCues>) => Math.max(...cues.flatMap((cue) => cue.lines.map((line) => [...line].length)));
    expect(longest(buildCues(timeline, lineMaxFor(56)))).toBeLessThanOrEqual(20);
    expect(longest(buildCues(timeline))).toBeLessThanOrEqual(16);
  });
});

describe("ffmpeg 인자", () => {
  it("새새 열매: 영상은 원본 구도 그대로, 사진은 잘리지 않을 만큼만 가운데로 확대한다", () => {
    expect(scenes.slice(0, 2).map((scene) => scene.kind)).toEqual(["video", "image"]);
    const args = buildFfmpegArgs(planTimeline(scenes.slice(0, 2), 8), {
      scenes: new Map([[1, "a.mp4"], [2, "b.jpg"]]), fitWhole: true,
      narration: "n.mp3", output: "out.mp4",
    }).join(" ");
    expect(args).not.toMatch(/min\(iw,ih\)/);
    // 사진만 움직인다(좌우 이동 없이 가운데로).
    expect(args.match(/perspective=/g)).toHaveLength(1);
    expect(args).toContain(`(1+${GENTLE_ZOOM}*on/`);
    expect(args).toContain("x0='((W-(W/(1+");
    expect(args).toContain("*0.5)'");
    // 영상은 화면 크기에, 사진은 확대할 만큼(1080/1.05 → 1028) 작게 놓는다.
    expect(args).toContain("scale=1080:1920:force_original_aspect_ratio=decrease");
    expect(args).toContain("scale=1028:1828:force_original_aspect_ratio=decrease");
    expect(args).toContain("boxblur=");
  });

  it("영상은 되감지 않고, 이미지는 반복 입력+확대, 내레이션 음량 정규화, 자막·길이 지정", () => {
    const timeline = planTimeline(scenes, 20);
    const args = buildFfmpegArgs(timeline, {
      scenes: new Map([[1, "a.mp4"], [2, "b.jpg"], [3, "c.mp4"], [4, "d.jpg"]]),
      narration: "n.mp3",
      output: "out.mp4",
    });
    const joined = args.join(" ");
    expect(joined).toContain(`-loop 1 -framerate 30 -t ${timeline.scenes[1].duration.toFixed(3)} -i b.jpg`);
    expect(joined).not.toContain("-stream_loop");
    expect(joined).toContain("tpad=stop_mode=clone:stop_duration=");
    expect(joined).not.toContain("setpts=2"); // 원본 길이를 모르면 느리게 하지 않는다
    // 정수 픽셀로 반올림해 떨리던 zoompan 대신 소수점 좌표를 보간하는 perspective, 영상은 프레임을 섞어 30fps
    expect(joined).not.toContain("zoompan");
    expect(joined).toContain("perspective=");
    expect(joined).toContain("[0:v]framerate=fps=30,split[a0][b0]");
    // 가로가 긴 소재는 가운데 정사각형 + 흐린 배경(9:16 소재는 그대로 꽉 참)
    expect(joined).toContain("[b0]crop='min(iw,ih)':ih,scale=1080:1920:force_original_aspect_ratio=decrease");
    expect(joined).toContain("boxblur=");
    expect(joined).toContain("[bg1][fg1]overlay=(W-w)/2:(H-h)/2,perspective=");
    expect(joined).toContain("concat=n=4:v=1:a=0");
    expect(joined).toContain("ass=subs.ass");
    expect(joined).toContain("[4:a]loudnorm=I=-14");
    expect(joined).not.toContain("atempo");
    expect(args.slice(-3)).toEqual(["-t", timeline.total.toFixed(3), "out.mp4"]);
    // 채널 배속: 음 높이는 그대로 두고 빠르게(정규화 앞에서)
    const fast = buildFfmpegArgs(timeline, { scenes: new Map([[1, "a.mp4"], [2, "b.jpg"], [3, "c.mp4"], [4, "d.jpg"]]), narration: "n.mp3", output: "out.mp4", speed: 1.3 });
    expect(fast.join(" ")).toContain("[4:a]atempo=1.3,loudnorm=I=-14");
    expect(() => buildFfmpegArgs(timeline, { scenes: new Map(), narration: "n", output: "o" })).toThrow("1번 장면 파일이 없습니다");
  });

  it("영상 장면이 내레이션보다 짧으면 최대 2배까지 느리게 재생한다", () => {
    expect(slowdownFor(5, 4)).toBe(1); // 원본이 길면 앞부분만
    expect(slowdownFor(5, 7.5)).toBe(1.5);
    expect(slowdownFor(5, 14)).toBe(MAX_SLOWDOWN); // 넘는 만큼은 마지막 화면 확대
    expect(slowdownFor(undefined, 7)).toBe(1);
    const timeline = planTimeline(scenes, 20);
    const first = timeline.scenes[0];
    const joined = buildFfmpegArgs(timeline, {
      scenes: new Map([[1, "a.mp4"], [2, "b.jpg"], [3, "c.mp4"], [4, "d.jpg"]]),
      narration: "n.mp3",
      output: "out.mp4",
      videoSeconds: new Map([
        [1, first.duration / 1.5],
        [3, 99],
      ]),
    }).join(" ");
    expect(joined).toContain("[0:v]setpts=1.500*PTS,framerate=fps=30,split[");
    expect(joined).toContain("[2:v]framerate=fps=30,split["); // 3번은 원본이 길어 그대로
  });

  it("이미지 확대·이동은 매 프레임 소수점 좌표로 계산한다(정수 반올림 떨림 없음), 방향은 장면마다 번갈아", () => {
    const right = kenBurns(7, true);
    expect(right).toContain("eval=frame");
    expect(right).toContain("interpolation=cubic");
    expect(right).toContain("on/210"); // 7초 × 30fps
    expect(right).toContain(`(1+${KEN_BURNS_ZOOM}*on/210)`);
    expect(kenBurns(7, false)).toContain("(1-on/210)");
  });

  it("결과 검사", () => {
    expect(checkOutput({ width: 1080, height: 1920, duration: 20.3, hasAudio: true }, 20.4)).toEqual([]);
    expect(checkOutput({ width: 720, height: 1280, duration: 15, hasAudio: false }, 20.4)).toEqual([
      "해상도 720×1280 (기대 1080×1920)",
      "길이 15.00초 (기대 20.40초)",
      "소리가 없습니다",
    ]);
  });
});

const hasFfmpeg = (() => {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!testDatabaseUrl || !hasFfmpeg)("영상 합성 (실제 DB·실제 ffmpeg, 시험 패턴 영상)", () => {
  const run = promisify(execFile);
  let drop: () => Promise<void>;
  let media: string;

  beforeAll(async () => {
    const schema = await createMigratedSchema("compose");
    drop = schema.drop;
    process.env.DATABASE_URL = schema.url;
    media = await mkdtemp(path.join(os.tmpdir(), "compose-test-"));
    const ff = (...args: string[]) => run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { cwd: media });
    await ff("-f", "lavfi", "-i", "testsrc=size=360x640:rate=24:duration=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", "v.mp4");
    await ff("-f", "lavfi", "-i", "testsrc2=size=400x400", "-frames:v", "1", "i.jpg");
    await ff("-f", "lavfi", "-i", "sine=f=440:d=8", "-c:a", "libmp3lame", "n.mp3");
    await ff("-f", "lavfi", "-i", "sine=f=440:d=60", "-c:a", "libmp3lame", "n60.mp3");
  }, 60_000);

  afterAll(async () => {
    const { getPool } = await import("@/lib/db");
    await getPool().end();
    await drop();
    await rm(media, { recursive: true, force: true });
  });

  it("새를 따라 왼쪽에서 오른쪽으로 움직이는 구도를 원본 재생 속도에 맞춘다", async () => {
    const timeline = planTimeline([scenes[0]], 1.6);
    await writeFile(path.join(media, "subs.ass"), buildAss(timeline));
    await run("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i",
      "color=red:s=160x180:r=24:d=1[r];color=blue:s=160x180:r=24:d=1[b];[r][b]hstack",
      "-c:v", "libx264", "halves.mp4"], { cwd: media });
    const focus = { width: 0.5, height: 1, points: [{ x: 0.25, y: 0.5 }, { x: 0.75, y: 0.5 }] };
    await run("ffmpeg", buildFfmpegArgs(timeline, {
      scenes: new Map([[1, "halves.mp4"]]), videoSeconds: new Map([[1, 1]]), narration: "n.mp3",
      fitWhole: true, focus: new Map([[1, focus]]), output: "tracked.mp4",
    }), { cwd: media });
    for (const [second, channel] of [["0.1", 0], ["0.35", 0], ["1.2", 2]] as const) {
      const { stdout } = await run("ffmpeg", ["-loglevel", "error", "-ss", second, "-i", "tracked.mp4",
        "-frames:v", "1", "-vf", "crop=16:16:532:952,scale=1:1", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"],
        { cwd: media, encoding: "buffer" });
      expect(stdout[channel]).toBeGreaterThan(200);
    }
  }, 60_000);

  it("새새 열매 사진은 끝까지 확대해도 원본 양 끝이 화면 안에 남는다", async () => {
    const timeline = planTimeline([{ ...scenes[1], no: 1 }], 3);
    await writeFile(path.join(media, "subs.ass"), buildAss(timeline));
    // 가로 사진: 양 끝에 얇은 빨강·파랑 띠, 가운데는 초록(흐린 배경은 가운데를 잘라 쓰므로 초록이 된다).
    await run("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i",
      "color=red:s=8x900[l];color=green:s=1584x900[m];color=blue:s=8x900[r];[l][m][r]hstack=3",
      "-frames:v", "1", "edges.png"], { cwd: media });
    await run("ffmpeg", buildFfmpegArgs(timeline, {
      scenes: new Map([[1, "edges.png"]]), narration: "n.mp3", fitWhole: true, output: "edges.mp4",
    }), { cwd: media });
    const pixel = async (second: string, x: number) => {
      const { stdout } = await run("ffmpeg", ["-loglevel", "error", "-ss", second, "-i", "edges.mp4",
        "-frames:v", "1", "-vf", `crop=2:2:${x}:958,scale=1:1`, "-pix_fmt", "rgb24", "-f", "rawvideo", "-"],
        { cwd: media, encoding: "buffer" });
      return [...stdout];
    };
    // 시작: 사진이 작게 놓여 화면 끝은 흐린 배경(초록).
    const [r0, g0] = await pixel("0.05", 1);
    expect(g0).toBeGreaterThan(r0);
    // 끝: 화면 끝까지 커졌지만 띠(약 5px)가 잘려 나가지 않았다.
    const end = (timeline.total - 0.1).toFixed(2);
    const [r1, g1, b1] = await pixel(end, 1);
    expect(r1).toBeGreaterThan(150);
    expect(Math.max(g1, b1)).toBeLessThan(110);
    const [r2, g2, b2] = await pixel(end, 1077);
    expect(b2).toBeGreaterThan(150);
    expect(Math.max(r2, g2)).toBeLessThan(110);
  }, 60_000);

  it("짧은 영상을 두 배 이상 늘려도 처음 색으로 돌아가지 않는다", async () => {
    const timeline = planTimeline([scenes[0]], 2.6);
    await writeFile(path.join(media, "subs.ass"), buildAss(timeline));
    await run("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i",
      "color=red:s=180x320:r=24:d=0.5[r];color=blue:s=180x320:r=24:d=0.5[b];[r][b]concat=n=2:v=1:a=0",
      "-c:v", "libx264", "short.mp4"], { cwd: media });
    const args = buildFfmpegArgs(timeline, {
      scenes: new Map([[1, "short.mp4"]]), videoSeconds: new Map([[1, 1]]), narration: "n.mp3", output: "long.mp4",
    });
    await run("ffmpeg", args, { cwd: media });
    // 2.3초는 반복 재생했으면 빨간 첫 부분으로 돌아갈 시점이다.
    const { stdout } = await run("ffmpeg", ["-loglevel", "error", "-ss", "2.3", "-i", "long.mp4",
      "-frames:v", "1", "-vf", "crop=16:16:20:20,scale=1:1", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"],
      { cwd: media, encoding: "buffer" });
    expect(stdout[2]).toBeGreaterThan(200);
    expect(stdout[0]).toBeLessThan(50);
  }, 60_000);

  it("장면 4개 + 내레이션 → 1080×1920 영상을 만들어 저장한다", async () => {
    const { query } = await import("@/lib/db");
    const { createEpisode, getEpisode, setComposeSettings } = await import("@/pipeline/episodes");
    const { saveScript } = await import("@/pipeline/scripts");
    const { toDraft } = await import("@/pipeline/script/schema");
    const { listAssets, saveAsset } = await import("@/pipeline/assets");
    const { runComposeStep } = await import("@/pipeline/steps/compose");

    const episode = await createEpisode({ topic: "합성", outline: "" });
    await saveScript(episode.id, toDraft(validSubmission()), { source: "generated", warnings: [], model: null, usage: null });
    await query("update episodes set status = 'rendering' where id = $1", [episode.id]);
    const fetchImpl = (async (url: string) => new Response(await readFile(path.join(media, path.basename(url))))) as unknown as typeof fetch;
    const uploads: { pathname: string; bytes: number }[] = [];
    const deps = {
      fetchImpl,
      put: async (pathname: string, body: Buffer) => {
        uploads.push({ pathname, bytes: body.length });
        return { url: `https://blob.example/${pathname}` };
      },
    };

    // 장면·내레이션이 없으면 시작하지 않는다.
    await expect(runComposeStep((await getEpisode(episode.id))!, { deps })).rejects.toThrow("장면 1·2·3·4번이 없습니다");
    for (const scene of validSubmission().scenes) {
      await saveAsset({
        episodeId: episode.id,
        kind: scene.kind,
        sceneNo: scene.no,
        model: "m",
        credits: 1,
        url: `https://blob.example/${scene.kind === "video" ? "v.mp4" : "i.jpg"}`,
        meta: { scriptVersion: 1 },
      });
    }
    await expect(runComposeStep((await getEpisode(episode.id))!, { deps })).rejects.toThrow("내레이션이 없습니다");
    // 대본을 다시 고쳐 버전이 바뀌면 예전 대본의 내레이션으로는 합성하지 않는다
    const stale = await saveAsset({ episodeId: episode.id, kind: "voice", model: "chirp3-hd", credits: 0, url: "https://blob.example/n.mp3", meta: { scriptVersion: 0 } });
    await expect(runComposeStep((await getEpisode(episode.id))!, { deps })).rejects.toThrow("대본이 바뀌었습니다");
    await query("delete from assets where id = $1", [stale.id]);
    await saveAsset({ episodeId: episode.id, kind: "voice", model: "eleven_v3", credits: 80, url: "https://blob.example/n.mp3", meta: { voiceName: "Sian" } });

    const result = await runComposeStep((await getEpisode(episode.id))!, { deps });
    expect(result.seconds).toBeCloseTo(8 + 0.4, 0);
    expect(uploads).toEqual([{ pathname: `episodes/${episode.id}/final.mp4`, bytes: expect.any(Number) }]);
    expect(uploads[0].bytes).toBeGreaterThan(10_000);
    const [final] = await listAssets(episode.id, "final");
    expect(final).toMatchObject({ credits: 0, url: `https://blob.example/episodes/${episode.id}/final.mp4` });
    expect(final.meta).toMatchObject({ scriptVersion: 1, voiceName: "Sian" });

    // 이미지 장면(2번)에 무료 클립(영상)을 넣으면 영상으로 합성한다.
    const clipAsset = await saveAsset({
      episodeId: episode.id,
      kind: "video",
      sceneNo: 2,
      model: "clip",
      credits: 0,
      url: "https://blob.example/v.mp4",
      meta: { scriptVersion: 1, clipId: 1 },
    });
    const again = await runComposeStep((await getEpisode(episode.id))!, { deps });
    expect(again.seconds).toBeCloseTo(8 + 0.4, 0);
    const [latest] = await listAssets(episode.id, "final");
    expect(latest.meta.sceneAssetIds).toContain(clipAsset.id);
    // 채널 기본값(1.0배·72px)으로 합성했고, 쓴 값을 남긴다.
    expect(latest.meta).toMatchObject({ narrationSpeed: 1, subtitleFont: 72 });

    // 이 편에서 고른 배속·자막 크기로 합성한다: 1.5배면 말하는 시간이 2/3 로 줄어든다(장면 최소 길이는 그대로).
    await setComposeSettings(episode.id, { narrationSpeed: 1.5, subtitleFont: 60 });
    const faster = await runComposeStep((await getEpisode(episode.id))!, { deps });
    expect(faster.seconds).toBeLessThan(again.seconds - 1);
    expect(faster.seconds).toBeCloseTo(planTimeline(validSubmission().scenes, 8 / 1.5).total, 0);
    const [fast] = await listAssets(episode.id, "final");
    expect(fast.meta).toMatchObject({ narrationSpeed: 1.5, subtitleFont: 60 });
    await setComposeSettings(episode.id, { narrationSpeed: 1, subtitleFont: 72 });

    // 내레이션이 길어 영상이 1분을 넘으면 합성하지 않는다(완성 영상도 늘지 않는다).
    await saveAsset({ episodeId: episode.id, kind: "voice", model: "eleven_v3", credits: 80, url: "https://blob.example/n60.mp3", meta: {} });
    await expect(runComposeStep((await getEpisode(episode.id))!, { deps })).rejects.toThrow(/영상이 60\.\d초가 됩니다\(59\.5초까지\)/);
    expect(await listAssets(episode.id, "final")).toHaveLength(3);
  }, 180_000);
});
