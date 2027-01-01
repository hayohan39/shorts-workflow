// GitHub Actions(pipeline.yml)가 호출하는 진입점.
//
//   npm run pipeline -- run  <step> <episodeId>            단계 실행
//   npm run pipeline -- fail <step> <episodeId> <message>  러너가 중간에 죽었을 때 실패 기록
//   npm run pipeline -- run  probe                         Claude 모델 목록·실제 비용 조회 (에피소드 없음)
//   npm run pipeline -- fail probe "" <message>
//   npm run pipeline -- run  clips|clips-adopt <collectionId>   영상 클립 수집 / 채택(다운로드·변환·Blob)
//   npm run pipeline -- fail clips|clips-adopt <collectionId> <message>
//   npm run pipeline -- run  clips-reset <episodeId>          편집형 쇼츠의 모든 장면 소재를 새로 찾아 바꾸기
//   npm run pipeline -- fail clips-reset <episodeId> <message>
//   npm run pipeline -- run  autopilot-plan [channel]         자동 운전: 지금 만들 채널 고르기(autopilot.yml)
//   npm run pipeline -- run  autopilot-make|autopilot-publish <channel>   한 편 만들기 / 예약 공개로 올리기
//   npm run pipeline -- fail autopilot <channel> <message>
//   npm run pipeline -- run  stats                             올린 쇼츠의 유튜브 성과 수집(무료)
//   npm run pipeline -- run  trends [force]                    트렌드·인기 검색어 수집(무료, trends.yml)
//   npm run pipeline -- run  weekly-report                     지난주 보고서(만들 차례일 때만)
//   npm run pipeline -- run  clips-daily                       편집형 소재 풀 매일 채우기(켜져 있을 때만)
//   npm run pipeline -- run  ideas <ideaRunId>                 채널 추천(기획안) 만들기
//   npm run pipeline -- fail ideas <ideaRunId> <message>
//   npm run pipeline -- run  ideas-daily                       매일 실행: 자동 추천이 켜져 있고 주기가 된 채널만
//
// 환경변수: DATABASE_URL, RUN_URL(이 Actions 실행 링크), GITHUB_STEP_SUMMARY(있으면 요약을 씀),
//           ANTHROPIC_API_KEY(script·probe·ideas),
//           ANTHROPIC_ADMIN_KEY(probe, 선택: 실제 청구 비용 조회), ANTHROPIC_COST_WORKSPACE_ID(선택: 그 워크스페이스만),
//           PIXABAY_API_KEY(clips), R2_*(파일을 만드는 단계),
//           YOUTUBE_CLIENT_ID·YOUTUBE_CLIENT_SECRET·채널별 리프레시 토큰(upload, channels.youtube_token_secret 이 이름)
import { appendFile } from "node:fs/promises";
import Anthropic from "@anthropic-ai/sdk";
import { getPool, hasDatabase } from "@/lib/db";
import { redact } from "@/lib/health";
import { failStep, getEpisode } from "@/pipeline/episodes";
import { detectBirds } from "@/pipeline/clips/detect";
import { adoptClips, type AdoptDeps } from "@/pipeline/clips/adopt";
import { planAutopilot } from "@/pipeline/autopilot/plan";
import { abortShort, makeShort, publishShort } from "@/pipeline/autopilot/run";
import { listRuns } from "@/pipeline/autopilot/store";
import { collectStats } from "@/pipeline/stats/collect";
import { makeWeeklyReport } from "@/pipeline/stats/report";
import { collectTrends } from "@/pipeline/trends/collect";
import { SOURCE_NAMES } from "@/pipeline/trends/store";
import { failSceneReset, runSceneReset } from "@/pipeline/clips/scene-reset";
import { placeAdopted } from "@/pipeline/clips/swap";
import { collectClips } from "@/pipeline/clips/collect";
import { createAdapters } from "@/pipeline/clips/sources";
import { collectPool } from "@/pipeline/clips/pool";
import { channelLabel, listChannels } from "@/pipeline/channels";
import { freshPixabayPhotoUrl } from "@/pipeline/clips/sources/pixabay";
import { failAdopt, failCollection, finishAdopt, isDailyEnabled, startAdopt, startCollection } from "@/pipeline/clips/store";
import { SOURCE_LABELS, type ClipSourceId } from "@/pipeline/clips/types";
import { ideasDaily, runIdeaRun, type IdeaRunResult } from "@/pipeline/ideas/run";
import { failIdeaRun } from "@/pipeline/ideas/store";
import { createSender } from "@/pipeline/script/generate";
import { formatUsd } from "@/pipeline/script/pricing";
import { refreshActualCosts } from "@/pipeline/costs";
import { collectClaudeModels, failProbe, finishProbe, startProbe } from "@/pipeline/probe";
import { listClaudeModels, readAnthropicKey } from "@/pipeline/providers/anthropic";
import { checkStorage, createBlobPut } from "@/pipeline/providers/blob";
import { createSynthesizer, readGoogleTtsKey } from "@/pipeline/providers/google-tts";
import { nextChainedStep, takeAutoMake } from "@/pipeline/chain";
import { moveFiles } from "@/pipeline/move-files";
import { runStep, type RunResult } from "@/pipeline/runner";
import { isStep, STATUS_LABELS, STEP_LABELS, TransitionError, type Step } from "@/pipeline/status";
import { handlers } from "@/pipeline/steps";
import { makeVoiceSamples } from "@/pipeline/voice-samples";

const USAGE = "사용법: pipeline run <step> <episodeId> | pipeline fail <step> <episodeId> <message>";

function parseTarget(stepArg: string | undefined, idArg: string | undefined): { step: Step; id: number } {
  if (!isStep(stepArg)) throw new Error(`알 수 없는 단계: ${stepArg ?? "(없음)"}\n${USAGE}`);
  const id = Number(idArg);
  if (!Number.isInteger(id) || id <= 0) throw new Error(`쇼츠 ID 가 올바르지 않습니다: ${idArg ?? "(없음)"}`);
  return { step: stepArg, id };
}

/** 실행 요약(로그·GITHUB_STEP_SUMMARY). 오류 메시지에 섞인 비밀값은 가린다. */
async function summary(lines: string[]): Promise<void> {
  const text = redact(lines.join("\n") + "\n");
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, text);
}

async function probe(command: string | undefined, message: string): Promise<number> {
  const title = "### Claude 모델 목록·실제 비용 조회";
  if (command === "fail") {
    await failProbe(message || "Actions 실행이 중간에 중단되었습니다.");
    await summary([title, "", "중단 기록"]);
    return 0;
  }
  if (command !== "run") throw new Error(USAGE);

  const started = await startProbe(process.env.RUN_URL || null);
  // 실제 청구 비용은 모델 목록과 따로 가져온다. 실패해도 모델 목록 조회를 막지 않는다(상태만 남김).
  const costs = await refreshActualCosts();
  try {
    const claudeModels = await collectClaudeModels(() => listClaudeModels(new Anthropic({ apiKey: readAnthropicKey() })));
    await finishProbe(started.id, { claudeModels });
    const claude = Array.isArray(claudeModels)
      ? `✅ Claude 모델 ${claudeModels.length}개`
      : `⚠️ Claude 모델 조회 실패: ${claudeModels.error}`;
    await summary([title, "", claude, "", costs]);
    return 0;
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    await failProbe(text, started.id);
    await summary([title, "", `❌ 실패: ${text}`, "", costs]);
    return 1;
  }
}

/** 목소리 미리 듣기 샘플(Google Chirp 3 HD). 없거나 문장이 바뀐 목소리만 만든다. 기록할 실행 상태는 없다. */
async function voiceSamples(command: string | undefined): Promise<number> {
  const title = "### 목소리 미리 듣기 샘플 (Google Chirp 3 HD)";
  if (command === "fail") return 0;
  if (command !== "run") throw new Error(USAGE);
  try {
    const result = await makeVoiceSamples(
      { synthesize: createSynthesizer(readGoogleTtsKey()), put: createBlobPut() },
      async (text) => console.log(text),
    );
    await summary([
      title,
      "",
      result.made ? `✅ ${result.made}개 · ${result.chars.toLocaleString("ko-KR")}자` : "✅ 모두 있어 만들지 않음",
    ]);
    return 0;
  } catch (error) {
    await summary([title, "", `❌ 실패: ${error instanceof Error ? error.message : String(error)}`]);
    return 1;
  }
}

/** 옛 저장소(Vercel Blob)에 남은 파일을 R2 로 옮긴다(무료, 원본은 지우지 않는다). */
async function moveOldFiles(command: string | undefined): Promise<number> {
  if (command === "fail") return 0;
  if (command !== "run") throw new Error(USAGE);
  const { moved, failures } = await moveFiles({ put: createBlobPut() }, console.log);
  await summary(["### 옛 파일 옮기기", "", `${failures.length ? "⚠️" : "✅"} ${moved}개 옮김, 실패 ${failures.length}개`, ...failures.map((line) => `- ${line}`)]);
  return failures.length ? 1 : 0;
}

const sendClaude = (params: Anthropic.MessageCreateParamsNonStreaming) =>
  new Anthropic({ apiKey: readAnthropicKey() }).messages.create(params);

function adoptDeps(channel: string | undefined): AdoptDeps {
  const pixabayKey = process.env.PIXABAY_API_KEY || null;
  return {
    detect: channel === "saesae" ? detectBirds : undefined,
    put: createBlobPut(),
    progress: async (text) => console.log(`채택 ${text}`),
    // Pixabay 사진 주소는 잠시만 쓸 수 있어 사진 ID 로 새 주소를 받는다(키가 없으면 저장된 주소로 시도).
    freshUrl: async (clip) =>
      clip.source === "pixabay" && clip.media === "image" && pixabayKey ? freshPixabayPhotoUrl(clip.sourceId, pixabayKey) : null,
  };
}

/** 영상 클립 수집(clips)·채택(clips-adopt). 대상은 clip_collections 의 ID. */
async function clips(command: string | undefined, step: "clips" | "clips-adopt", idArg: string | undefined, message: string) {
  const id = Number(idArg);
  if (!Number.isInteger(id) || id <= 0) throw new Error(`수집 ID 가 올바르지 않습니다: ${idArg ?? "(없음)"}`);
  const adopt = step === "clips-adopt";
  const title = `### 영상 클립 ${adopt ? "채택" : "수집"} #${id}`;
  if (command === "fail") {
    const reason = message || "Actions 실행이 중간에 중단되었습니다.";
    await (adopt ? failAdopt(id, reason) : failCollection(id, reason));
    await summary([title, "", "중단 기록"]);
    return 0;
  }
  if (command !== "run") throw new Error(USAGE);

  const runUrl = process.env.RUN_URL || null;
  const started = await (adopt ? startAdopt(id, runUrl) : startCollection(id, runUrl));
  if (!started) {
    await summary([
      title,
      "",
      `⏭️ 시작하지 않음: ${adopt ? "수집이 끝나지 않았거나 없는 수집입니다." : "없거나 이미 끝난 수집입니다."}`,
    ]);
    return 1;
  }
  try {
    const target = started.episodeId ? await getEpisode(started.episodeId) : null;
    if (adopt) {
      // 채우기가 실패해도 채택은 끝났다. 대본을 승인할 때 다시 채운다.
      const place = () =>
        placeAdopted(started).catch((error: unknown) => {
          console.warn(`장면 채우기 실패: ${error instanceof Error ? error.message : String(error)}`);
          return 0;
        });
      const count = await adoptClips(id, adoptDeps(target?.channel)).catch(async (error: unknown) => {
        // 일부만 실패했으면 저장한 소재는 장면에 넣고, 실패는 화면에 알린다.
        await place();
        throw error;
      });
      // 에피소드에서 고른 클립이면, 대본이 이미 승인됐을 때 바로 장면을 채운다(아니면 승인할 때 채운다).
      // 저장이 끝났다고 적기 전에 넣어야, 그 사이에 합성이 예전 소재로 시작하지 않는다.
      const filled = await place();
      await finishAdopt(id);
      await summary([title, "", `✅ ${count}개 채택${filled ? ` · 쇼츠 #${started.episodeId} 장면 ${filled}개 채움` : ""}`]);
    } else {
      const done = await collectClips(started, {
        adapters: createAdapters(),
        send: sendClaude,
        birds: target?.channel === "saesae",
      });
      const sources = Object.entries(done.sourceResults).map(
        ([source, result]) =>
          `- ${SOURCE_LABELS[source as ClipSourceId]}: ${result.found}개 중 ${result.kept}개 선택${result.error ? ` (⚠️ ${result.error})` : ""}`,
      );
      await summary([
        title,
        "",
        `✅ 키워드 ${done.keywords.join(", ")} · 합계 ${done.totalSeconds ?? 0}초${done.shortfall ? ` · ${done.shortfall}` : ""}`,
        "",
        ...sources,
      ]);
    }
    return 0;
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    await (adopt ? failAdopt(id, text) : failCollection(id, text));
    await summary([title, "", `❌ 실패: ${text}`]);
    return 1;
  }
}

/** 편집형 쇼츠의 모든 장면 소재를 새로 찾아 바꾼다(대본은 그대로, 무료 소스 + Claude 검색어·고르기). */
async function clipsReset(command: string | undefined, idArg: string | undefined, message: string): Promise<number> {
  const id = Number(idArg);
  if (!Number.isInteger(id) || id <= 0) throw new Error(`쇼츠 ID 가 올바르지 않습니다: ${idArg ?? "(없음)"}`);
  const title = `### 쇼츠 #${id} · 장면 소재 새로 찾기`;
  if (command === "fail") {
    await failSceneReset(id, message || "Actions 실행이 중간에 중단되었습니다.");
    await summary([title, "", "중단 기록"]);
    return 0;
  }
  if (command !== "run") throw new Error(USAGE);
  try {
    const episode = await getEpisode(id);
    const results = await runSceneReset(id, process.env.RUN_URL || null, {
      adapters: createAdapters(),
      send: sendClaude,
      adopt: adoptDeps(episode?.channel),
    });
    await summary([
      title,
      "",
      ...(results.length
        ? results.map((result) => `- 장면 ${result.sceneNo}: ${result.error ? `❌ ${result.error}` : `✅ ${result.title}`}`)
        : ["⏭️ 시작하지 않음: 대기 중인 장면이 없습니다."]),
    ]);
    // 실패한 장면은 화면에 이유가 남는다. 하나라도 바꿨으면 실행은 성공으로 본다.
    return results.some((result) => !result.error) ? 0 : 1;
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    await failSceneReset(id, text);
    await summary([title, "", `❌ 실패: ${text}`]);
    return 1;
  }
}

/** 자동 운전(autopilot.yml): 만들 채널 고르기 → 한 편 만들기 → 예약 공개. */
async function autopilot(command: string | undefined, step: string, channel: string, message: string): Promise<number> {
  const title = `### 자동 운전 · ${channel || "오늘"}`;
  const runUrl = process.env.RUN_URL || null;
  if (command === "fail") {
    await abortShort(channel, await listRuns(channel), message || "Actions 실행이 중간에 중단되었습니다.");
    await summary([title, "", "중단 기록"]);
    return 0;
  }
  if (command !== "run") throw new Error(USAGE);
  if (step === "autopilot-plan") {
    const plan = await planAutopilot(channel || null);
    const channels = plan.filter((item) => item.make).map((item) => item.channel);
    if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `channels=${JSON.stringify(channels)}\n`);
    await summary([title, "", ...(plan.length ? plan.map((item) => `- ${item.channel}: ${item.make ? "만들기" : "쉼"} · ${item.reason}`) : ["켜 둔 채널이 없습니다."])]);
    return 0;
  }
  try {
    if (step === "autopilot-make") {
      const run = await makeShort(channel, {
        handlers,
        send: createSender(new Anthropic({ apiKey: readAnthropicKey() })),
        create: sendClaude,
        adapters: createAdapters(),
        adopt: adoptDeps(channel),
        checkStorage,
        runUrl,
      });
      await summary([title, "", run ? `✅ 쇼츠 #${run.episodeId} 완성` : "⏭️ 이미 만드는 중이라 시작하지 않음"]);
    } else {
      const published = await publishShort(channel, { handlers, runUrl });
      await summary([title, "", published ? `✅ 쇼츠 #${published.episodeId} · ${published.publishAt.toISOString()} 예약 공개` : "⏭️ 올릴 영상이 없음"]);
    }
    return 0;
  } catch (error) {
    await summary([title, "", `❌ ${error instanceof Error ? error.message : String(error)}`]);
    return 1;
  }
}

/** 유튜브 성과 수집(무료). 못 가져온 것은 이유를 채널에 남긴다. 모든 채널이 실패했을 때만 실패. */
async function stats(command: string | undefined): Promise<number> {
  if (command === "fail") return 0;
  if (command !== "run") throw new Error(USAGE);
  const results = await collectStats();
  await summary([
    "### 유튜브 성과 수집",
    "",
    ...(results.length
      ? results.map((result) => `- ${result.channel}: ${result.videos ? `✅ ${result.videos}편` : "❌"}${result.note ? ` · ⚠️ ${result.note}` : ""}`)
      : ["공개된 쇼츠가 없습니다."]),
  ]);
  return !results.length || results.some((result) => result.videos) ? 0 : 1;
}

/** 트렌드 수집. 키가 없는 소스는 건너뛰므로, 모두 실패했을 때만 실패로 끝난다. */
async function trends(command: string | undefined, force: boolean): Promise<number> {
  if (command !== "run") throw new Error(USAGE);
  const results = await collectTrends({ force });
  await summary([
    "### 트렌드 수집",
    "",
    ...results.map((result) => `- ${SOURCE_NAMES[result.source]}: ${result.note ? `⚠️ ${result.note}` : `✅ ${result.count}개`}`),
  ]);
  return results.some((result) => !result.note) ? 0 : 1;
}

/** 지난주 보고서(매일 실행에서 부르고, 만들 차례가 아니면 바로 끝난다). */
async function weeklyReport(command: string | undefined): Promise<number> {
  if (command !== "run") throw new Error(USAGE);
  const report = await makeWeeklyReport(sendClaude);
  await summary([
    "### 주간 보고서",
    "",
    report
      ? `✅ ${report.weekStart} 주 · 채널 ${report.channels}개${report.error ? ` · ⚠️ 해설 없이 숫자만: ${report.error}` : ""}`
      : "⏭️ 만들 차례가 아님",
  ]);
  return 0;
}

/** 매일 소재 풀 채우기: 켜져 있으면 편집형 채널마다 오래 안 쓴 검색어로 새 소재를 더한다(무료 소스, Claude 없음). */
async function clipsDaily(command: string | undefined): Promise<number> {
  if (command !== "run") throw new Error(USAGE);
  const title = "### 편집형 소재 풀 매일 채우기";
  if (!(await isDailyEnabled())) {
    await summary([title, "", "⏭️ 꺼져 있어 건너뜀 (클립 보관함 화면에서 켤 수 있습니다)"]);
    return 0;
  }
  const lines = [title, ""];
  let failed = false;
  for (const channel of (await listChannels()).filter((item) => item.route === "clips")) {
    try {
      const result = await collectPool(channel.slug, { adapters: createAdapters(), refresh: true });
      lines.push(
        `- ${channelLabel(channel)}: 새 소재 ${result.added}개 (${result.keywords.join(", ") || "검색어 없음"}) · 정리 ${result.pruned}개 · 안 쓴 소재 ${result.stock}개`,
        ...result.errors.map((error) => `  - ⚠️ ${redact(error)}`),
      );
    } catch (error) {
      failed = true;
      lines.push(`- ${channelLabel(channel)}: ❌ ${redact(error instanceof Error ? error.message : String(error))}`);
    }
  }
  await summary(lines);
  return failed ? 1 : 0;
}

function ideaLines(result: IdeaRunResult): string[] {
  const cost = result.costUsd === null ? "" : ` · 비용 약 ${formatUsd(result.costUsd)}`;
  return [
    `✅ 기획안 ${result.ideas.length}개${cost}`,
    "",
    ...result.ideas.map((idea) => `- ${idea.title} (${idea.targetSeconds}초)`),
  ];
}

/** 채널 추천 한 번(대시보드 "지금 추천 받기"). */
async function ideas(command: string | undefined, idArg: string | undefined, message: string): Promise<number> {
  const id = Number(idArg);
  if (!Number.isInteger(id) || id <= 0) throw new Error(USAGE);
  const title = `### 채널 추천 #${id}`;
  if (command === "fail") {
    await failIdeaRun(id, message || "Actions 실행이 중간에 중단되었습니다.");
    await summary([title, "", "실패로 기록했습니다."]);
    return 0;
  }
  if (command !== "run") throw new Error(USAGE);
  try {
    const send = createSender(new Anthropic({ apiKey: readAnthropicKey() }));
    await summary([title, "", ...ideaLines(await runIdeaRun(id, { send, runUrl: process.env.RUN_URL || null }))]);
    return 0;
  } catch (error) {
    await summary([title, "", `❌ 실패: ${error instanceof Error ? error.message : String(error)}`]);
    return 1;
  }
}

/** 매일 실행: 자동 추천이 켜져 있고 주기가 된 채널만(기본 꺼짐). */
async function ideasDailyCommand(command: string | undefined): Promise<number> {
  if (command !== "run") throw new Error(USAGE);
  const title = "### 채널 추천 매일 실행";
  const send = createSender(new Anthropic({ apiKey: readAnthropicKey() }));
  const outcomes = await ideasDaily({ send, runUrl: process.env.RUN_URL || null });
  if (!outcomes.length) {
    await summary([
      title,
      "",
      "⏭️ 주기가 된 채널이 없습니다(자동 추천이 꺼져 있거나, 최근에 만들었거나, 보지 않은 기획안이 많음).",
    ]);
    return 0;
  }
  for (const outcome of outcomes) {
    await summary([
      `${title} · ${outcome.channel}`,
      "",
      ...(outcome.result ? ideaLines(outcome.result) : [`❌ 실패: ${outcome.error}`]),
    ]);
  }
  return outcomes.every((outcome) => outcome.result) ? 0 : 1;
}

async function main(argv: string[]): Promise<number> {
  const [command, stepArg, idArg, ...rest] = argv;
  if (stepArg === "probe") return probe(command, rest.join(" "));
  if (stepArg === "move-files") return moveOldFiles(command);
  if (stepArg === "voice-samples") return voiceSamples(command);
  if (stepArg === "clips" || stepArg === "clips-adopt") return clips(command, stepArg, idArg, rest.join(" "));
  if (stepArg === "clips-reset") return clipsReset(command, idArg, rest.join(" "));
  if (stepArg?.startsWith("autopilot")) return autopilot(command, stepArg, idArg ?? "", rest.join(" "));
  if (stepArg === "stats") return stats(command);
  if (stepArg === "trends") return trends(command, idArg === "force");
  if (stepArg === "weekly-report") return weeklyReport(command);
  if (stepArg === "clips-daily") return clipsDaily(command);
  if (stepArg === "ideas") return ideas(command, idArg, rest.join(" "));
  if (stepArg === "ideas-daily") return ideasDailyCommand(command);
  const { step, id } = parseTarget(stepArg, idArg);
  const title = `### 쇼츠 #${id} · ${STEP_LABELS[step]}`;

  if (command === "run") {
    try {
      const runUrl = process.env.RUN_URL || null;
      // 하박 자동 만들기 표시는 시작할 때 읽고 끈다(이 실행만 이어 간다).
      const auto = await takeAutoMake(step, id);
      const result = await runStep(id, step, { handlers, runUrl });
      if (result.ok) {
        await summary([title, "", `✅ 완료 → ${STATUS_LABELS[result.episode.status]}`]);
        // 같은 실행에서 이어 갈 단계(pipeline/chain.ts): 장면 생성 → 합성, 하박 "자동 만들기" 가사 맞추기 → 이미지 → 합성.
        let current: RunResult = result;
        let done: Step = step;
        const follow = () => nextChainedStep(done, current.episode, { auto });
        for (let next = await follow(); next; next = await follow()) {
          current = await runStep(id, next, { handlers, runUrl });
          done = next;
          await summary([
            `### 쇼츠 #${id} · ${STEP_LABELS[next]}`,
            "",
            current.ok ? `✅ 완료 → ${STATUS_LABELS[current.episode.status]}` : `❌ 실패: ${current.error}`,
          ]);
          if (!current.ok) return 1;
        }
        return 0;
      }
      await summary([title, "", `❌ 실패: ${result.error}`]);
      return 1;
    } catch (error) {
      if (error instanceof TransitionError) {
        await summary([title, "", `⏭️ 시작하지 않음: ${error.message}`]);
        return 1;
      }
      throw error;
    }
  }

  if (command === "fail") {
    const message = rest.join(" ") || "Actions 실행이 중간에 중단되었습니다.";
    const episode = await failStep(id, step, message);
    await summary([title, "", `상태: ${STATUS_LABELS[episode.status]}${episode.error ? ` (${episode.error})` : ""}`]);
    return 0;
  }

  throw new Error(USAGE);
}

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() =>
    hasDatabase()
      ? getPool()
          .end()
          .catch(() => {})
      : undefined,
  );
