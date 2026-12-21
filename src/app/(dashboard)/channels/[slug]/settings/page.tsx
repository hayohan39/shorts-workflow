import { notFound } from "next/navigation";
import Link from "next/link";
import { requireSession } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import { CHANNEL_NAME_MAX, DESCRIPTION_FOOTER_MAX, getChannel, VIDEO_NOTICE_MAX } from "@/pipeline/channels";
import { listCategories } from "@/pipeline/ideas/store";
import {
  categoryIdeaPromptKey,
  channelIdeaPromptKey,
  PROMPT_MAX,
  promptHistory,
  scriptPromptKey,
  type PromptVersion,
} from "@/pipeline/prompts";
import { ChannelSettingsForm } from "./channel-settings-form";
import { CharacterForm } from "./character-form";
import { IdeaSettingsForm, PoolKeywordsForm, PromptForm } from "./idea-settings-forms";
import { KEYWORDS_PER_RUN, listPoolKeywords, POOL_KEYWORD_MAX } from "@/pipeline/clips/pool";
import { listExamples, PROMPT_EXAMPLES, type ChannelExample } from "@/pipeline/examples";
import { DeleteExampleButton } from "@/components/example-buttons";

export const dynamic = "force-dynamic";

const SETUP_DOC = "https://github.com/hayohan39/shorts-workflow/blob/main/docs/youtube-setup.md";

export default async function ChannelSettingsPage({ params }: PageProps<"/channels/[slug]/settings">) {
  await requireSession();
  const channel = await getChannel((await params).slug);
  if (!channel) notFound();
  const categories = await listCategories(channel.slug);
  const stories = channel.route === "clips";
  const prompts = [
    {
      key: channelIdeaPromptKey(channel.slug),
      label: stories ? "스토리 후보 요청" : "채널 공통",
      hint: stories
        ? "어떤 이야기를 원하는지(채널 성격·예시 주제·피할 것). 소재 목록과 형식은 앱이 붙입니다."
        : "채널 소개·시청자·말투·피할 것. 모든 카테고리 추천에 함께 들어갑니다.",
    },
    ...categories.map((category) => ({
      key: categoryIdeaPromptKey(category.id),
      label: `카테고리: ${category.name}`,
      hint: "이 카테고리에서 어떤 쇼츠 거리를 원하는지.",
    })),
  ];
  const hasIdeas = categories.length > 0 || stories;
  const [histories, scriptHistory, keywords, examples] = await Promise.all([
    hasIdeas ? Promise.all(prompts.map((prompt) => promptHistory(prompt.key))) : [],
    // 음악형은 대본 대신 제목·컨셉·이미지 프롬프트에 같은 "채널 지침"을 쓴다(music/guidance.ts).
    promptHistory(scriptPromptKey(channel.slug)),
    stories ? listPoolKeywords(channel.slug) : [],
    listExamples(channel.slug),
  ]);
  const exampleGroups = [
    { kind: "idea", label: stories ? "스토리 후보" : channel.route === "music" ? "노래 시나리오(추천)" : "추천 기획안" },
    ...(channel.route === "music" ? [] : [{ kind: "script", label: "대본" }]),
  ].map((group) => ({ ...group, items: examples.filter((example) => example.kind === group.kind) }));
  const historyItems = (items: PromptVersion[]) =>
    items.map((item) => ({ version: item.version, body: item.body, savedAt: formatDateTime(item.createdAt) }));

  return (
    <>
      <section>
        <ChannelSettingsForm
          key={channel.slug}
          channel={channel}
          nameMax={CHANNEL_NAME_MAX}
          limits={{ notice: VIDEO_NOTICE_MAX, footer: DESCRIPTION_FOOTER_MAX }}
        />
      </section>
      <section id="character" className="stack">
        <h2>대표 캐릭터</h2>
        <p className="muted small">
          {channel.route === "clips"
            ? "이 채널은 무료 영상 클립으로 장면을 채워 지금은 캐릭터를 쓰지 않습니다. 미리 올려 두면 AI 장면을 만들 때 쓸 수 있습니다."
            : "참고 이미지를 올리고 켜 두면, Claude 가 캐릭터가 나오면 좋을 장면을 고르고 그 장면은 참고 이미지 모델(Seedream 4.5 Edit 등)로 캐릭터를 맞춰 만듭니다. 꺼 두거나 이미지가 없으면 지금처럼 만듭니다."}
        </p>
        <CharacterForm
          slug={channel.slug}
          character={channel.character}
          usage={
            channel.route === "music"
              ? "하박 장면 이미지"
              : channel.route === "clips"
                ? "AI 장면이 생기면"
                : "AI 이미지 장면, 영상 장면은 아직 제외"
          }
        />
      </section>
      {channel.route === "music" ? (
        <section id="script" className="stack">
          <h2>채널 지침 (Claude)</h2>
          <p className="muted small">
            모든 하박 곡에서 Claude 가 가사를 보고 제목·컨셉을 지을 때와 장면 이미지 프롬프트를 쓸 때 같이 받는 지시입니다. 곡마다
            다른 지시는 쇼츠 가사 탭의 &ldquo;제작 방향&rdquo;에 적으세요. 저장하면 다음 실행부터 적용되고, 새 버전으로 남아
            되돌릴 수 있습니다.
          </p>
          <PromptForm
            promptKey={scriptPromptKey(channel.slug)}
            label="채널 지침"
            hint="예: 제목은 짧고 말장난 위주, 이모지 하나. 이미지는 늘 같은 너구리 캐릭터, 따뜻한 수채화 톤. 사람 얼굴은 그리지 않기."
            body={scriptHistory[0]?.body ?? ""}
            history={historyItems(scriptHistory)}
            max={PROMPT_MAX}
          />
        </section>
      ) : (
        <section id="script" className="stack">
          <h2>대본 지침</h2>
          <p className="muted small">
            대본을 쓸 때 Claude 에게 주는 이 채널의 성격·근거 기준·피할 표현입니다. 분량·장면·훅·출처 같은 공통 형식은 앱이 따로
            붙이고, 모든 채널에 같이 줄 지시는 <Link href="/settings#script-common">설정의 대본 공통 지침</Link>에 적습니다.
            저장하면 다음 대본부터 적용되고, 새 버전으로 남아 되돌릴 수 있습니다.
          </p>
          <PromptForm
            promptKey={scriptPromptKey(channel.slug)}
            label="채널 지침"
            hint="예: 채널 소개, 근거를 찾을 곳, 쓰지 말 표현, 말투."
            body={scriptHistory[0]?.body ?? ""}
            history={historyItems(scriptHistory)}
            max={PROMPT_MAX}
          />
        </section>
      )}
      <section id="examples" className="stack">
        <h2>참고 사례</h2>
        <p className="muted small">
          추천 카드와 대본 탭의 &ldquo;참고 사례로 저장&rdquo;으로 모은 좋은 예·피할 예입니다. 다음 추천·대본을 만들 때 판정마다 최근{" "}
          {PROMPT_EXAMPLES}개를 Claude 에게 같이 보냅니다. 저장할 때의 내용이 그대로 남습니다.
        </p>
        {exampleGroups.map((group) => (
          <div key={group.kind} className="stack">
            <h3>
              {group.label} <span className="muted small">· {group.items.length}개</span>
            </h3>
            {group.items.length ? (
              <ul className="example-list">
                {group.items.map((example) => (
                  <ExampleItem key={example.id} example={example} />
                ))}
              </ul>
            ) : (
              <p className="muted small">아직 없습니다.</p>
            )}
          </div>
        ))}
      </section>
      {hasIdeas ? (
        <section id="ideas" className="stack">
          <h2>추천</h2>
          <IdeaSettingsForm
            slug={channel.slug}
            auto={channel.ideasAuto}
            everyDays={channel.ideasEveryDays}
            what={
              stories
                ? "소재 풀을 채우고(무료) 스토리 후보를 만듭니다(1회 약 $0.04)"
                : "카테고리마다 기획안을 하나씩 만듭니다(1회 약 $0.05)"
            }
            costPerRun={stories ? 0.04 : 0.05}
          />
          {stories ? (
            <PoolKeywordsForm
              slug={channel.slug}
              keywords={keywords.map((keyword) => keyword.keyword)}
              max={POOL_KEYWORD_MAX}
              perRun={KEYWORDS_PER_RUN}
            />
          ) : null}
          <h3>추천 프롬프트</h3>
          <p className="muted small">
            기획안을 만들 때 Claude에게 주는 요청입니다. 형식과 길이, 최근 주제를 피하라는 지시는 앱이 붙입니다.
            {channel.route === "music" && " 노래 길이는 위의 기본 영상 길이에서 설정하세요."}
            {" "}여기에는 내용만 적으면 됩니다. 저장할 때마다 새 버전으로 남고 되돌릴 수 있습니다.
          </p>
          {prompts.map((prompt, index) => (
            <PromptForm
              key={prompt.key}
              promptKey={prompt.key}
              label={prompt.label}
              hint={prompt.hint}
              body={histories[index][0]?.body ?? ""}
              history={historyItems(histories[index])}
              max={PROMPT_MAX}
            />
          ))}
        </section>
      ) : null}
      <section>
        <h2>유튜브 연결</h2>
        <p className="small">
          이 채널의 리프레시 토큰은 GitHub Secret <code>{channel.youtubeTokenSecret}</code> 에서 읽습니다(업로드 단계에만
          넘깁니다).
        </p>
        <ol className="small setup-steps">
          <li>
            내 컴퓨터에서 <code>node scripts/youtube-auth.mjs</code> 를 실행하고, 구글 로그인 화면에서 <strong>이 채널</strong>을
            고릅니다.
          </li>
          <li>
            끝에 나오는 리프레시 토큰을 GitHub → Settings → Secrets and variables → Actions 에{" "}
            <code>{channel.youtubeTokenSecret}</code> 이름으로 넣습니다.
          </li>
          <li>함께 나오는 채널 ID(UC…)를 위 &ldquo;유튜브 채널 ID&rdquo; 에 넣고 저장합니다.</li>
        </ol>
        <p className="muted small">
          자세한 순서:{" "}
          <a href={SETUP_DOC} target="_blank" rel="noreferrer">
            docs/youtube-setup.md
          </a>
        </p>
      </section>
    </>
  );
}

function ExampleItem({ example }: { example: ChannelExample }) {
  return (
    <li className="card stack">
      <div className="row between">
        <strong>{example.verdict === "good" ? "👍 좋은 예" : "👎 피할 예"}</strong>
        <span className="muted small">
          {formatDateTime(example.updatedAt)}
          {example.episodeId ? (
            <>
              {" "}
              · <Link href={`/episodes/${example.episodeId}?tab=script#script`}>쇼츠 #{example.episodeId}</Link>
            </>
          ) : null}
        </span>
      </div>
      {example.note ? <p className="small">{example.note}</p> : null}
      <details>
        <summary className="small">{example.content.split("\n")[0]}</summary>
        <p className="prewrap small">{example.content}</p>
      </details>
      <DeleteExampleButton id={example.id} />
    </li>
  );
}
