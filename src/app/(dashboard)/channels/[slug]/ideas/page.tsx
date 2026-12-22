import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/auto-refresh";
import { requireSession } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import { dispatchAvailability } from "@/lib/github";
import { getChannel } from "@/pipeline/channels";
import type { LengthRange } from "@/pipeline/script/schema";
import { isRunActive, latestIdeaRun, listCategories, listIdeas, type Idea, type IdeaRun } from "@/pipeline/ideas/store";
import { formatUsd, scriptRunEstimateLabel } from "@/pipeline/script/pricing";
import { DEFAULT_SCRIPT_MODEL } from "@/pipeline/script/model";
import { getSettings } from "@/pipeline/settings";
import { getClips, type StoredClip } from "@/pipeline/clips/store";
import { KEYWORDS_PER_RUN, POOL_TARGET, poolStock } from "@/pipeline/clips/pool";
import { STORY_COUNT } from "@/pipeline/ideas/stories";
import { ClipMedia } from "../../../clips/clip-card";
import { IdeaActions, RequestIdeasButton } from "./idea-forms";
import { ExampleButtons } from "@/components/example-buttons";
import { CopyButton } from "@/components/copy-button";
import { sunoPrompt } from "@/pipeline/music/suno";
import { EXAMPLE_NOTE_MAX, listExamples, type ChannelExample } from "@/pipeline/examples";

export const dynamic = "force-dynamic";

/** 렌더 중에 Date.now() 를 직접 부르지 않게(react-hooks/purity) 모듈 함수로 둔다. */
const runActive = (run: IdeaRun | null) => isRunActive(run);

function RunStatus({ run }: { run: IdeaRun | null }) {
  if (!run) return <p className="muted small">아직 추천을 받은 적이 없습니다.</p>;
  const cost = run.costUsd === null ? "" : ` · 비용 약 ${formatUsd(run.costUsd)}`;
  const when = `${formatDateTime(run.createdAt)} ${run.trigger === "schedule" ? "자동" : "직접"}`;
  if (runActive(run)) {
    return (
      <p className="small">⏳ 기획안을 만드는 중입니다 ({run.progress ?? "Actions 가 시작하기를 기다리는 중"}). 보통 1분 안팎.</p>
    );
  }
  if (run.status === "failed") {
    return (
      <p className="error small">
        최근 추천 실패({when}): {run.error}
        {run.runUrl ? (
          <>
            {" "}
            <a href={run.runUrl} target="_blank" rel="noreferrer">
              실행 로그
            </a>
          </>
        ) : null}
      </p>
    );
  }
  return (
    <p className="muted small">
      최근 추천: {when}
      {cost}
    </p>
  );
}

function IdeaCard({
  idea,
  category,
  clips,
  canStart,
  scriptCost,
  music,
  example,
  lengthRange,
}: {
  idea: Idea;
  category: string | null;
  /** 스토리 후보의 장면 소재(장면 순서) */
  clips: StoredClip[];
  canStart: boolean;
  scriptCost: string;
  music: boolean;
  example: ChannelExample | null;
  lengthRange: LengthRange;
}) {
  const prompt = music ? sunoPrompt(idea.outline, idea.musicStyle, idea.targetSeconds) : "";
  return (
    <li className="card idea-card">
      <div className="row between">
        <span className="badge">{idea.clipIds ? `스토리 · 장면 ${idea.clipIds.length}개` : (category ?? "카테고리 없음")}</span>
        <span className="muted small">
          {idea.targetSeconds}초 · {formatDateTime(idea.createdAt)}
        </span>
      </div>
      <strong className="card-title idea-title">{idea.title}</strong>
      {!music && <p className="idea-hook">“{idea.hook}”</p>}
      {clips.length ? (
        <ol className="story-strip">
          {clips.map((clip, index) => (
            <li key={clip.id}>
              <span className="story-no">{index + 1}</span>
              <ClipMedia clip={clip} className="story-media" />
              <span className="small muted story-name">{clip.title}</span>
            </li>
          ))}
        </ol>
      ) : null}
      {music ? (
        <div className="stack suno-prompt">
          <p className="small">
            <strong>🎵 Suno 프롬프트</strong>
          </p>
          <p className="small">{prompt}</p>
          <div className="row">
            <CopyButton text={prompt} label="프롬프트 복사" />
          </div>
        </div>
      ) : (
        <p className="prewrap small">{idea.outline}</p>
      )}
      {idea.reason ? <p className="muted small">💡 {idea.reason}</p> : null}
      <IdeaActions
        idea={idea}
        startLabel={
          music ? "이걸로 만들기 (음원 올리기로)" : canStart ? `이걸로 만들기 (대본 생성 ${scriptCost})` : "이걸로 쇼츠 만들기"
        }
        showLength={!music && !idea.clipIds}
        outlineLabel={music ? "Suno 프롬프트" : "목차"}
        lengthRange={lengthRange}
      />
      <ExampleButtons kind="idea" sourceId={idea.id} saved={example} noteMax={EXAMPLE_NOTE_MAX} />
    </li>
  );
}

/** 채널 추천: 카테고리마다 하나씩 받은 기획안을 보고 고른다. 고른 것만 대본(근거 조사)으로 만든다. */
export default async function ChannelIdeasPage({ params }: PageProps<"/channels/[slug]/ideas">) {
  await requireSession();
  const channel = await getChannel((await params).slug);
  if (!channel) notFound();
  const [categories, run, fresh, saved, discarded, settings, examples] = await Promise.all([
    listCategories(channel.slug),
    latestIdeaRun(channel.slug),
    listIdeas(channel.slug, ["new"]),
    listIdeas(channel.slug, ["saved"]),
    listIdeas(channel.slug, ["discarded"], 20),
    getSettings(),
    listExamples(channel.slug),
  ]);
  const exampleByIdea = new Map(examples.flatMap((example) => (example.ideaId ? [[example.ideaId, example] as const] : [])));
  const scriptCost = scriptRunEstimateLabel(settings.scriptModel || DEFAULT_SCRIPT_MODEL);
  const stories = channel.route === "clips";
  const music = channel.route === "music";
  if (!categories.length && !stories) notFound();
  const [clips, stock] = stories
    ? await Promise.all([
        getClips([...fresh, ...saved, ...discarded].flatMap((idea) => idea.clipIds ?? [])),
        poolStock(channel.slug),
      ])
    : [[], 0];
  const clipById = new Map(clips.map((clip) => [clip.id, clip]));
  const names = new Map(categories.map((category) => [category.id, category.name]));
  const availability = dispatchAvailability();
  const active = runActive(run);
  const card = (idea: Idea) => (
    <IdeaCard
      key={idea.id}
      idea={idea}
      category={idea.categoryId ? (names.get(idea.categoryId) ?? null) : null}
      clips={(idea.clipIds ?? []).flatMap((id) => clipById.get(id) ?? [])}
      canStart={availability.ok}
      scriptCost={scriptCost}
      music={music}
      example={exampleByIdea.get(idea.id) ?? null}
      lengthRange={channel.lengthRange}
    />
  );

  return (
    <>
      <AutoRefresh active={active} />
      <section className="stack">
        <p className="small">
          {channel.ideasAuto ? (
            <>
              🔁 자동 추천 켜짐: {channel.ideasEveryDays === 1 ? "매일" : `${channel.ideasEveryDays}일마다`} 새벽 3시 무렵,{" "}
              {stories
                ? `스토리 후보 ${STORY_COUNT}개.`
                : `카테고리(${categories.map((category) => category.name).join(" · ")})마다 하나씩.`}
            </>
          ) : (
            <>
              자동 추천은 꺼져 있습니다. <Link href={`/channels/${channel.slug}/settings#ideas`}>채널 설정</Link>에서 켜거나, 지금
              바로 받을 수 있습니다.
            </>
          )}
        </p>
        <RunStatus run={run} />
        <RequestIdeasButton
          slug={channel.slug}
          disabled={!availability.ok || active}
          label={
            stories ? `지금 스토리 후보 받기 (${STORY_COUNT}개, 약 $0.04)` : `지금 추천 받기 (${categories.length}개, 약 $0.05)`
          }
        />
        {stories ? (
          <p className="muted small">
            소재 풀: 아직 안 쓴 영상·사진 {stock}개.{" "}
            {channel.slug === "saesae"
              ? `지금 받기를 누르면 검색어 ${KEYWORDS_PER_RUN}개를 돌아가며 새 영상·사진도 찾습니다.`
              : stock >= POOL_TARGET
              ? "충분해서 이번에는 새로 모으지 않습니다."
              : "부족하면 받기 전에 무료 소스에서 새 소재를 더 모읍니다(검색어를 돌아가며, 이미 있는 소재는 빼고)."}
          </p>
        ) : null}
        {availability.ok ? null : <p className="warn small">{availability.reason}</p>}
        <p className="muted small">
          {stories
            ? `후보는 장면 소재·제목·훅·목차까지만 만듭니다. 고른 후보만 소재를 내려받고 사실 확인과 대본으로 넘어갑니다(대본 1편 ${scriptCost}).`
            : music
              ? "기획안마다 Suno 노래 설명 칸에 바로 붙여 넣을 짧은 프롬프트(상황·메뉴·느낌·길이)가 있습니다. 고르면 하박 쇼츠가 만들어지고, Suno 에서 만든 음원을 올리면 이어집니다(추가 비용 없음)."
              : `기획안은 제목·훅·목차·길이까지만 만듭니다. 고른 기획안만 근거 조사와 대본으로 넘어갑니다(대본 1편 ${scriptCost}).`}
        </p>
      </section>

      <h2 className="list-title">새 추천 {fresh.length ? `(${fresh.length})` : ""}</h2>
      {fresh.length ? <ul className="cards">{fresh.map(card)}</ul> : <p className="muted small">새 기획안이 없습니다.</p>}

      <h2 className="list-title">저장한 기획안 {saved.length ? `(${saved.length})` : ""}</h2>
      {saved.length ? <ul className="cards">{saved.map(card)}</ul> : <p className="muted small">저장한 기획안이 없습니다.</p>}

      {discarded.length ? (
        <details className="manual idea-discarded">
          <summary>폐기한 기획안 (최근 {discarded.length}개)</summary>
          <p className="muted small">폐기한 주제도 다음 추천에서 겹치지 않게 참고합니다.</p>
          <ul className="cards">{discarded.map(card)}</ul>
        </details>
      ) : null}
    </>
  );
}
