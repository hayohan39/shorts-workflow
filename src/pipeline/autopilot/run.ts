import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { listAssets, type Asset } from "@/pipeline/assets";
import { checkFinal, checkNarration, sceneFrames, smallJpeg } from "@/pipeline/autopilot/media-check";
import { isPassed, MIN_SCORE, MIN_TOPIC, OK_SCORE, REVIEW_MODEL, reviewFinal, reviewScript, reviewTopics, type FinalIssue } from "@/pipeline/autopilot/review";
import { slotFor } from "@/pipeline/autopilot/plan";
import {
  leftoverEpisode,
  readyRun,
  saveReview,
  startRun,
  updateRun,
  type AutopilotRun,
  type ReviewIssue,
  type ReviewStage,
} from "@/pipeline/autopilot/store";
import { addTopic, decideTopic, draftingTopics, queuedTopics, requeueTopic, scoreTopic } from "@/pipeline/autopilot/topics";
import { activeCharacter } from "@/pipeline/character";
import { getChannel, type Channel } from "@/pipeline/channels";
import { adoptClips, type AdoptDeps } from "@/pipeline/clips/adopt";
import { CLIP_MODEL, saveFraming } from "@/pipeline/clips/episode";
import { isFocus } from "@/pipeline/clips/focus";
import type { CreateMessage } from "@/pipeline/clips/keywords";
import { fillScenesFromPicks, listPicks } from "@/pipeline/clips/picks";
import { requestSceneReset, runSceneReset } from "@/pipeline/clips/scene-reset";
import { episodeCollection, failAdopt, finishAdopt, requestAdopt, startAdopt } from "@/pipeline/clips/store";
import type { SourceAdapter } from "@/pipeline/clips/types";
import { decide, failStep, getEpisode, SCHEDULE_MIN_LEAD_MS, setUploadPlan, type Episode } from "@/pipeline/episodes";
import { runIdeaRun } from "@/pipeline/ideas/run";
import { createEpisodeFromIdea } from "@/pipeline/ideas/stories";
import { claimIdea, countOpenIdeas, decideIdea, nextIdea, requestIdeaRun } from "@/pipeline/ideas/store";
import { channelIdeaPromptKey, currentPrompts, scriptPromptKey } from "@/pipeline/prompts";
import { runStep, type StepHandlers } from "@/pipeline/runner";
import { prepareSceneRedo } from "@/pipeline/scene-redo";
import type { SendMessage } from "@/pipeline/script/generate";
import { fitTargetSeconds } from "@/pipeline/script/schema";
import { latestScript, NOTE_MAX, recentScripts, saveScript, setReviewerNote, type Script } from "@/pipeline/scripts";
import { isBusy, STEP_LABELS, type Step } from "@/pipeline/status";
import { download } from "@/pipeline/steps/compose";
import { scenesDone } from "@/pipeline/steps/render";
import { signalLines } from "@/pipeline/trends/store";
import { meterClaude } from "@/pipeline/usage";

// 자동 운전: 사람이 누르던 순서를 그대로 밟되, 고르기와 승인을 AI 리뷰가 대신한다.
//   fillQueue     (큐가 비었을 때) 기획안 3개(모자라면 추천) → 대본 → 주제 검증 → 대본 리뷰 → 통과한 것만 큐에
//   makeShort     큐에서 하나 → 내레이션 → 장면 → 합성 → AI 최종 리뷰 → 영상 승인
//   publishShort  비공개 + 예약 공개로 올리기. 유튜브 키를 제작 과정에 넘기지 않으려고 따로 돈다(autopilot.yml).
// 리뷰에서 막히면 스스로 고친다: 대본은 지적을 넣어 다시 쓰고, 장면은 그 장면만 다시 만들거나 찾는다.
// 정해진 횟수 안에 못 고치면 올리지 않고 멈춘다. 만든 쇼츠는 남아서 사람이 이어서 고칠 수 있다.

const SCRIPT_TRIES = 3;
const FINAL_FIXES = 2;
/** 한 번에 비교할 주제 수 */
const TOPICS = 3;
/** OK 가 아닌 대본을 고쳐 보는 횟수 */
const TOPIC_FIXES = 3;
/** 쓸 만한 주제가 나올 때까지 3개씩 추천받는 횟수. 여기까지도 없으면 그날 본 것 중 가장 높은 것으로 만든다(만드는 날에는 한 편을 보장). */
const FILL_TRIES = 3;

/** 내용이 모자라 떨어뜨리는 것. 외부 서비스 오류와 구분한다(그때는 주제를 버리지 않고 다음 실행에서 이어 한다). */
class Rejected extends Error {}

export interface AutopilotDeps {
  handlers: StepHandlers;
  /** 추천·대본용(웹 검색 도구) */
  send: SendMessage;
  /** 리뷰·소재 고르기용 */
  create: CreateMessage;
  adapters: SourceAdapter[];
  adopt: AdoptDeps;
  /** 돈을 쓰기 전에 파일 저장소와 필요한 파일이 열리는지 본다(안 되면 throw) */
  checkStorage?: (needed: string[]) => Promise<void>;
  runUrl: string | null;
  log?: (text: string) => void;
  now?: () => number;
  /** 파일 검사. 테스트에서 바꿔 끼운다. */
  media?: { checkNarration: typeof checkNarration; checkFinal: typeof checkFinal; sceneFrames: typeof sceneFrames; download: typeof download };
}

/** 한 편을 업로드 직전까지 만든다(자동 운전이 꺼져 있으면 사람의 확인을 기다리는 데까지). 같은 채널에서 이미 도는 중이면 null. 실패하면 이유를 기록하고 다시 던진다. */
export async function makeShort(slug: string, deps: AutopilotDeps): Promise<AutopilotRun | null> {
  const now = deps.now ?? Date.now;
  const channel = await getChannel(slug);
  if (!channel) throw new Error(`채널 ${slug} 을 찾을 수 없습니다.`);
  const run = await startRun(slug, await slotFor(channel, now()), deps.runUrl, now());
  if (!run) return null;
  const progress = async (text: string) => {
    (deps.log ?? console.log)(text);
    await updateRun(run.id, { progress: text });
  };
  let started: number | null = null;
  try {
    await deps.checkStorage?.(channel.route === "ai" ? (activeCharacter(channel.character)?.imageUrls ?? []) : []);
    // 지난번에 다 만들고 올리지 못한 것이 있으면 새로 만들지 않는다.
    let episodeId = await leftoverEpisode(slug);
    if (episodeId === null) {
      if (!(await queuedTopics(slug)).length) await fillQueue(channel, deps, progress, (id) => updateRun(run.id, { episodeId: id }));
      const [topic] = await queuedTopics(slug);
      if (!topic) throw new Error("추천받은 주제의 대본이 모두 사실 검토를 통과하지 못했습니다. 아래 탈락한 주제의 이유를 확인하세요.");
      episodeId = topic.episodeId;
      await updateRun(run.id, { episodeId, progress: "큐에서 주제를 꺼냈습니다" });
      await decideTopic(episodeId, "used");
      started = episodeId;
      const maker = new Maker(channel, episodeId, deps, progress);
      await maker.narration();
      await maker.scenes();
      await maker.video();
      // 자동 운전을 켜기 전(채널 시험 중)에는 사람이 보고 올린다.
      if (!channel.autopilot.enabled) {
        await updateRun(run.id, { status: "review", progress: "영상 완성. 쇼츠 화면에서 보고 승인한 뒤 올리세요" });
        return { ...run, status: "review", episodeId };
      }
      await decide(episodeId, "approve-video");
    }
    await updateRun(run.id, { status: "ready", episodeId, progress: "영상 완성, 업로드 대기" });
    return { ...run, status: "ready", episodeId };
  } catch (error) {
    // 내용 문제가 아니면 주제를 잃지 않게 되돌려, 다음 실행에서 이어 만든다.
    if (started !== null && !(error instanceof Rejected)) await requeueTopic(started);
    await updateRun(run.id, { status: "failed", error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

interface Judged {
  maker: Maker;
  topic: number;
  /** 지금까지 가장 높은 점수와 그때의 대본 */
  score: number;
  script: Script;
  reason: string;
  fix: string;
}

/**
 * 큐 채우기: 주제 3개를 대본까지 만들어 심사한다.
 *   OK(7점 이상)는 모두 큐에 넣는다. OK 가 없으면 6점 이상 중 가장 높은 하나를 넣는다. 그것도 없으면 새로 3개를 추천받는다.
 *   FILL_TRIES 번 해도 없으면 그동안 본 것 중 가장 높은 것을 넣는다. 사실 검토는 어느 경우든 통과해야 한다.
 */
async function fillQueue(channel: Channel, deps: AutopilotDeps, progress: (text: string) => Promise<void>, working: (episodeId: number) => Promise<void>): Promise<void> {
  /** 큐에 넣으면 true. 사실 검토에서 막히면 떨어뜨린다. */
  const enqueue = async ({ maker }: Judged) => {
    await working(maker.id);
    try {
      await maker.verify();
      await decideTopic(maker.id, "queued");
      return true;
    } catch (error) {
      if (!(error instanceof Rejected)) throw error;
      await decideTopic(maker.id, "dropped", { reason: error.message });
      return false;
    }
  };
  /** 높은 것부터 하나가 들어갈 때까지. 시도하지 않은 나머지를 돌려준다. */
  const enqueueBest = async (list: Judged[]) => {
    const rest = [...list].sort((a, b) => overall(b) - overall(a) || b.score - a.score);
    while (rest.length) if (await enqueue(rest.shift()!)) return { found: true, rest };
    return { found: false, rest };
  };
  const drop = async (list: Judged[]) => {
    for (const { maker } of list) await decideTopic(maker.id, "dropped");
  };

  // 6점이 안 된 것은 마지막에 쓸 수도 있어 바로 떨어뜨리지 않고 모아 둔다.
  const low: Judged[] = [];
  let tried = false;
  for (let attempt = 1; attempt <= FILL_TRIES; attempt++) {
    const seen = new Set(low.map((item) => item.maker.id));
    const ids = (await draftingTopics(channel.slug)).map((topic) => topic.episodeId).filter((id) => !seen.has(id));
    if (ids.length < TOPICS) ids.push(...(await draftTopics(channel, TOPICS - ids.length, deps, progress)));
    if (!ids.length) break;
    tried = true;
    const makers = ids.map((id) => new Maker(channel, id, deps, progress));
    for (const [index, maker] of makers.entries()) {
      await working(maker.id);
      await progress(`주제 ${index + 1}/${makers.length} 대본 쓰는 중`);
      await maker.draft();
    }
    const judged = await judge(channel, makers, deps, progress);
    const good = judged.filter((item) => item.topic >= MIN_TOPIC);
    let found = false;
    for (const item of good.filter((entry) => entry.score >= OK_SCORE)) found = (await enqueue(item)) || found;
    let spare = good.filter((item) => item.score >= MIN_SCORE && item.score < OK_SCORE);
    if (!found) ({ found, rest: spare } = await enqueueBest(spare));
    low.push(...judged.filter((item) => overall(item) < MIN_SCORE));
    if (found) return drop([...spare, ...low]);
  }
  if (!tried) throw new Error("만들 수 있는 기획안이 없습니다. 추천 프롬프트나 소재 풀을 확인하세요.");
  if (!low.length) return; // 점수는 됐지만 모두 사실 검토에서 막혔다
  await progress("6점을 넘은 주제가 없어 가장 높은 것으로 만듭니다");
  await drop((await enqueueBest(low)).rest);
}

/** 주제성과 대본 중 낮은 쪽. 소재가 약하면 대본이 좋아도 그만큼만 본다. */
const overall = ({ topic, score }: Pick<Judged, "topic" | "score">) => Math.min(topic, score);

/** 기획안을 골라 쇼츠로 만든다(대본 전). 기획안이 모자라면 추천을 한 번 돌린다. */
async function draftTopics(channel: Channel, count: number, deps: AutopilotDeps, progress: (text: string) => Promise<void>): Promise<number[]> {
  if ((await countOpenIdeas(channel.slug)) < count) {
    await progress("새 주제 추천 받는 중");
    await runIdeaRun((await requestIdeaRun(channel.slug, "schedule")).id, { send: deps.send, runUrl: deps.runUrl, adapters: deps.adapters });
  }
  const ids: number[] = [];
  while (ids.length < count) {
    const idea = await nextIdea(channel.slug);
    if (!idea) break;
    try {
      const id = await claimIdea(
        idea.id,
        async (claimed) =>
          (
            await createEpisodeFromIdea(claimed, {
              title: claimed.title,
              outline: claimed.outline,
              targetSeconds: fitTargetSeconds(claimed.targetSeconds, channel.lengthRange),
            })
          ).episodeId,
      );
      await addTopic(channel.slug, id, idea.title);
      ids.push(id);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      // 소재가 정리돼 없어진 스토리 등. 버리고 다음 것으로.
      await progress(`"${idea.title}" 은(는) 만들 수 없어 건너뜁니다: ${error.message}`);
      await decideIdea(idea.id, "discarded");
    }
  }
  return ids;
}

/**
 * 대본을 나란히 놓고 점수를 매긴다. 주제성은 처음에 한 번만 정하고, 6점이 안 되면 고치지 않는다.
 * OK 가 아니면 지적대로 고쳐서 다시 본다(TOPIC_FIXES 번까지). 고친 것이 더 나쁘면 버리고 가장 높았던 대본을 남기므로 점수가 내려가지 않는다.
 */
async function judge(channel: Channel, makers: Maker[], deps: AutopilotDeps, progress: (text: string) => Promise<void>): Promise<Judged[]> {
  const review = meterClaude(deps.create, { kind: "review", channel: channel.slug });
  const [prompts, signals] = await Promise.all([currentPrompts([channelIdeaPromptKey(channel.slug)]), signalLines(channel.slug, new Date((deps.now ?? Date.now)()))]);
  const own = new Set(makers.map((maker) => maker.id));
  const recent = await recentScripts({ id: 0, channel: channel.slug }, 10 + own.size);
  const recentTitles = recent.filter((script) => !own.has(script.episodeId)).map((script) => script.title);
  const best = new Map<number, Judged>();
  let waiting = makers;
  for (let round = 0; waiting.length; round++) {
    await progress(`AI 가 주제 ${waiting.length}개를 심사하는 중${round ? ` (${round}번 고침)` : ""}`);
    const candidates = await Promise.all(
      waiting.map(async (maker) => {
        const before = best.get(maker.id);
        return {
          script: await maker.latest(),
          clips: channel.route === "clips" ? (await listPicks(maker.id)).map((clip) => clip.title) : [],
          previous: before ? `${before.score}점. ${before.fix || before.reason}` : null,
        };
      }),
    );
    const verdicts = await reviewTopics({ candidates, guide: prompts.get(channelIdeaPromptKey(channel.slug))?.body ?? channel.name, recentTitles, signals }, review);
    const rewrite: Maker[] = [];
    for (const [index, maker] of waiting.entries()) {
      const { script } = candidates[index];
      const { score, reason, fix, ...first } = verdicts[index];
      const before = best.get(maker.id);
      const topic = before?.topic ?? first.topic;
      const better = !before || score >= before.score;
      const kept: Judged = better ? { maker, topic, score, script, reason, fix } : before;
      best.set(maker.id, kept);
      const passes = topic >= MIN_TOPIC && kept.score >= OK_SCORE;
      await saveReview({
        episodeId: maker.id,
        stage: "topic",
        scriptVersion: script.version,
        passed: passes,
        issues: [
          {
            scene: null,
            severity: passes ? "minor" : "blocker",
            problem: `주제 ${topic}점 · 대본 ${score}점${better ? "" : `(고치기 전 ${before.score}점보다 낮아 이전 대본을 씁니다)`} · ${reason}`,
            fix,
          },
        ],
        model: REVIEW_MODEL,
      });
      await scoreTopic(maker.id, overall(kept), kept.reason);
      if (!better) await maker.restore(kept.script);
      if (!passes && topic >= MIN_TOPIC && round < TOPIC_FIXES) {
        await maker.rewrite(`지금 대본의 좋은 점은 그대로 두고 아래만 고친다.\n${kept.fix || kept.reason}`);
        rewrite.push(maker);
      }
    }
    waiting = rewrite;
  }
  return makers.map((maker) => best.get(maker.id)!);
}

/** 스토리 소재 저장. 일부가 실패해도 계속한다(빈 장면은 영상 만들 때 새로 찾는다). */
async function adoptStory(collectionId: number, deps: AutopilotDeps): Promise<void> {
  await requestAdopt(collectionId);
  await startAdopt(collectionId, deps.runUrl);
  try {
    await adoptClips(collectionId, deps.adopt);
    await finishAdopt(collectionId);
  } catch (error) {
    await failAdopt(collectionId, error instanceof Error ? error.message : String(error));
  }
}

class Maker {
  private readonly review: CreateMessage;
  private readonly media;

  constructor(
    private readonly channel: Channel,
    readonly id: number,
    private readonly deps: AutopilotDeps,
    private readonly progress: (text: string) => Promise<void>,
  ) {
    this.review = meterClaude(deps.create, { kind: "review", episodeId: id, channel: channel.slug });
    this.media = deps.media ?? { checkNarration, checkFinal, sceneFrames, download };
  }

  private async episode(): Promise<Episode> {
    const episode = await getEpisode(this.id);
    if (!episode) throw new Error(`쇼츠 #${this.id} 가 지워졌습니다.`);
    return episode;
  }

  async latest(): Promise<Script> {
    const script = await latestScript(this.id);
    if (!script) throw new Error("대본이 없습니다.");
    return script;
  }

  /** 단계 하나. 외부 서비스가 잠깐 실패했을 수 있어 한 번 더 해 본다. */
  private async step(step: Step): Promise<void> {
    await this.progress(`${STEP_LABELS[step]} 중`);
    const options = { handlers: this.deps.handlers, runUrl: this.deps.runUrl };
    const first = await runStep(this.id, step, options);
    if (first.ok) return;
    await this.progress(`${STEP_LABELS[step]} 다시 시도 중`);
    const second = await runStep(this.id, step, options);
    if (!second.ok) throw new Error(`${STEP_LABELS[step]} 실패: ${second.error}`);
  }

  private async record(stage: ReviewStage, version: number, issues: ReviewIssue[], model = REVIEW_MODEL): Promise<boolean> {
    const passed = isPassed(issues);
    await saveReview({ episodeId: this.id, stage, scriptVersion: version, passed, issues, model });
    return passed;
  }

  /** ffmpeg 로 찾은 파일 문제를 검토 기록 모양으로. */
  private fileIssues(problems: string[]): ReviewIssue[] {
    return problems.map((problem) => ({ scene: null, severity: "blocker", problem, fix: "" }));
  }

  /** 대본을 쓴다. 지난 실행에서 이미 썼으면 그대로 쓴다. */
  async draft(): Promise<void> {
    if ((await this.episode()).status !== "script_review") await this.step("script");
  }

  /** 예전 대본을 새 버전으로 되살린다(늘 가장 최근 버전을 쓰므로). */
  async restore(script: Script): Promise<void> {
    await saveScript(this.id, script, { source: "generated", warnings: script.warnings, model: script.model, usage: null });
  }

  /** 지적을 넣어 대본을 다시 쓴다. */
  async rewrite(note: string): Promise<void> {
    const script = await this.latest();
    await decide(this.id, "reject-script");
    await setReviewerNote(script.id, note.slice(0, NOTE_MAX));
    await this.step("script");
  }

  /** AI 가 대본의 사실·표현을 검토한다. 막히면 지적을 넣어 다시 쓴다. 통과하면 소재를 저장하고 승인한다. */
  async verify(): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      const [episode, script] = [await this.episode(), await this.latest()];
      await this.progress(`AI 가 "${script.title}" 대본을 검토하는 중 (${attempt}번째)`);
      const [picks, recent, prompts] = await Promise.all([
        episode.route === "clips" ? listPicks(this.id) : [],
        recentScripts(episode, 10),
        currentPrompts([scriptPromptKey(this.channel.slug)]),
      ]);
      const issues = await reviewScript(
        {
          script,
          topic: episode.topic,
          guide: prompts.get(scriptPromptKey(this.channel.slug))?.body ?? "",
          clips: picks.map((clip) => clip.title),
          recentTitles: recent.map((item) => item.title),
        },
        this.review,
      );
      if (await this.record("script", script.version, issues)) {
        await decide(this.id, "approve-script");
        if (episode.route === "clips") await this.savePicked();
        return;
      }
      const note = issues
        .filter((issue) => issue.severity === "blocker")
        .map((issue) => `- ${issue.scene ? `장면 ${issue.scene}: ` : ""}${issue.problem} → ${issue.fix}`)
        .join("\n");
      if (attempt >= SCRIPT_TRIES) throw new Rejected(`대본이 사실·표현 검토를 ${SCRIPT_TRIES}번 통과하지 못했습니다.\n${note}`);
      await this.rewrite(note);
    }
  }

  /** 채널 목소리로 내레이션을 만들고, 끊기거나 이상하면 한 번 더 만든다. */
  async narration(): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      await this.step("voice");
      const [voice] = await listAssets(this.id, "voice");
      const { narration, version } = await this.latest();
      const problems = await this.inTemp(async (dir) => {
        const file = path.join(dir, "narration.mp3");
        await this.media.download(voice.url!, file);
        return this.media.checkNarration(file, narration);
      });
      if (await this.record("voice", version, this.fileIssues(problems), "ffmpeg")) return;
      if (attempt >= 2) throw new Rejected(`내레이션이 이상합니다: ${problems.join(", ")}`);
      await this.progress(`내레이션을 다시 만듭니다: ${problems.join(", ")}`);
    }
  }

  /** 장면을 채운다: 생성형은 이미지를 만들고, 편집형은 저장하지 못한 소재만 새로 찾는다. */
  async scenes(): Promise<void> {
    if (this.channel.route === "ai") return this.step("render");
    if ((await this.current()).missing.length) await this.savePicked();
    const { missing } = await this.current();
    if (missing.length) await this.refind(missing);
  }

  /** 고른 소재 중 아직 저장하지 못한 것을 저장하고 장면에 넣는다. */
  private async savePicked(): Promise<void> {
    const collection = await episodeCollection(this.id);
    if (collection) await adoptStory(collection.id, this.deps);
    await fillScenesFromPicks(await this.episode());
  }

  /** 합성하고 AI 가 완성 영상을 검토한다. 막힌 장면은 고쳐서 다시 합성한다. */
  async video(): Promise<void> {
    for (let round = 0; ; round++) {
      await this.step("compose");
      const script = await this.latest();
      const { done } = await this.current();
      await this.progress(`AI 가 완성 영상을 검토하는 중 (${round + 1}번째)`);
      const issues = await this.reviewVideo(script, done);
      if (await this.record("final", script.version, issues)) return;
      const blockers = issues.filter((issue) => issue.severity === "blocker");
      const summary = blockers.map((issue) => `${issue.scene ? `장면 ${issue.scene}: ` : ""}${issue.problem}`).join("\n");
      if (round >= FINAL_FIXES) throw new Rejected(`완성 영상이 AI 리뷰를 통과하지 못했습니다.\n${summary}`);
      await this.fix(script, done, blockers, summary);
    }
  }

  private async reviewVideo(script: Script, done: Map<number, Asset>): Promise<FinalIssue[]> {
    const [final] = await listAssets(this.id, "final");
    return this.inTemp(async (dir) => {
      const file = path.join(dir, "final.mp4");
      await this.media.download(final.url!, file);
      const problems = await this.media.checkFinal(file);
      // 파일 자체가 이상하면 장면을 바꿔도 낫지 않는다.
      if (problems.length) {
        await this.record("final", script.version, this.fileIssues(problems), "ffmpeg");
        throw new Rejected(`완성 영상 파일이 이상합니다: ${problems.join(", ")}`);
      }
      const reference = script.scenes.some((scene) => scene.character) ? activeCharacter(this.channel.character)?.imageUrls[0] : undefined;
      let character: Anthropic.ImageBlockParam | null = null;
      if (reference) {
        const source = path.join(dir, "character");
        await this.media.download(reference, source);
        const data = (await smallJpeg(source, path.join(dir, "character.jpg"))).toString("base64");
        character = { type: "image", source: { type: "base64", media_type: "image/jpeg", data } };
      }
      return reviewFinal(
        {
          script,
          frames: await this.media.sceneFrames(file, script.scenes, Number(final.meta.seconds)),
          clipScenes: [...done].filter(([, asset]) => asset.model === CLIP_MODEL).map(([no]) => no),
          character,
        },
        this.review,
      );
    });
  }

  private async fix(script: Script, done: Map<number, Asset>, blockers: FinalIssue[], summary: string): Promise<void> {
    if (blockers.some((issue) => issue.scene === null || issue.kind === "caption"))
      throw new Rejected(`완성 영상에 스스로 고칠 수 없는 문제가 있습니다.\n${summary}`);
    const refind: number[] = [];
    let redo = false;
    for (const [no, issue] of new Map(blockers.map((item) => [item.scene!, item]))) {
      const asset = done.get(no)!;
      await this.progress(`장면 ${no} 고치는 중: ${issue.problem}`);
      if (asset.model !== CLIP_MODEL) {
        await prepareSceneRedo(this.id, no, issue.fix || script.scenes.find((scene) => scene.no === no)!.prompt);
        redo = true;
      } else if (issue.kind === "cropped" && isFocus(asset.meta.birdFocus) && asset.meta.framing !== "whole") {
        // 자동 구도가 잘라 낸 것이면 원본 전체를 보인다.
        await saveFraming(this.id, asset.id, "whole");
      } else {
        refind.push(no);
      }
    }
    if (refind.length) await this.refind(refind);
    if (redo) await this.step("render");
  }

  /** 편집형 장면의 소재를 새로 찾아 넣는다. 하나라도 못 찾으면 멈춘다. */
  private async refind(sceneNos: number[]): Promise<void> {
    await this.progress(`장면 ${sceneNos.join("·")} 소재를 새로 찾는 중`);
    await requestSceneReset(await this.episode(), sceneNos);
    const results = await runSceneReset(this.id, this.deps.runUrl, { adapters: this.deps.adapters, send: this.deps.create, adopt: this.deps.adopt });
    const failed = results.filter((result) => result.error);
    if (failed.length) throw new Rejected(failed.map((result) => `장면 ${result.sceneNo} 소재를 찾지 못했습니다: ${result.error}`).join("\n"));
  }

  private async current(): Promise<{ done: Map<number, Asset>; missing: number[] }> {
    const script = await this.latest();
    const done = scenesDone(await listAssets(this.id), script.version);
    return { done, missing: script.scenes.map((scene) => scene.no).filter((no) => !done.has(no)) };
  }

  private async inTemp<T>(work: (dir: string) => Promise<T>): Promise<T> {
    const dir = await mkdtemp(path.join(os.tmpdir(), `autopilot-${this.id}-`));
    try {
      return await work(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}

/** 다 만든 쇼츠를 예약 공개로 올린다. 올릴 것이 없으면 null. */
export async function publishShort(
  slug: string,
  options: { handlers: StepHandlers; runUrl: string | null; now?: () => number },
): Promise<{ episodeId: number; publishAt: Date } | null> {
  const now = (options.now ?? Date.now)();
  const [channel, run] = [await getChannel(slug), await readyRun(slug)];
  if (!channel || !run?.episodeId) return null;
  // 만드는 데 오래 걸려 공개 시각이 다가왔으면 다음 시각으로 미룬다.
  const publishAt = run.publishAt.getTime() > now + SCHEDULE_MIN_LEAD_MS ? run.publishAt : await slotFor(channel, now);
  await updateRun(run.id, { progress: "유튜브에 예약하는 중", publishAt });
  await setUploadPlan(run.episodeId, "private", publishAt, now);
  const result = await runStep(run.episodeId, "upload", options);
  if (!result.ok) {
    await updateRun(run.id, { status: "failed", error: `업로드 실패(다음 실행에서 이 영상부터 다시 올립니다): ${result.error}` });
    throw new Error(result.error);
  }
  await updateRun(run.id, { status: "scheduled" });
  return { episodeId: run.episodeId, publishAt };
}

/** Actions 가 중간에 끊겼을 때: 도는 중이던 실행과 단계를 실패로 적는다. */
export async function abortShort(slug: string, runs: AutopilotRun[], message: string): Promise<void> {
  for (const run of runs.filter((item) => item.channel === slug && (item.status === "running" || item.status === "ready"))) {
    await updateRun(run.id, { status: "failed", error: message });
    const episode = run.episodeId ? await getEpisode(run.episodeId) : null;
    if (episode?.step && isBusy(episode)) await failStep(episode.id, episode.step, message);
  }
}
