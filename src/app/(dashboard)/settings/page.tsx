import { AutoRefresh } from "@/components/auto-refresh";
import { requireSession } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import { dispatchAvailability } from "@/lib/github";
import type { ModelOption } from "@/pipeline/catalog";
import { isProbeBusy, latestProbe, latestSuccessfulProbe, needsRefresh, type ProbeState } from "@/pipeline/probe";
import { DEFAULT_ASSIST_MODEL, DEFAULT_SCRIPT_MODEL } from "@/pipeline/script/model";
import { recommendedOption } from "@/pipeline/recommended";
import { getManyMotionsAccount } from "@/pipeline/accounts";
import { getCostStatus, monthlyActualCost, recentCosts, utcMonthStart } from "@/pipeline/costs";
import { formatUsd } from "@/pipeline/script/pricing";
import { scriptCostSince } from "@/pipeline/scripts";
import { getSettings } from "@/pipeline/settings";
import { DEFAULT_VOICE_ID, DEFAULT_VOICE_MODEL, VOICE_MODELS, VOICES, voiceLabel } from "@/pipeline/voices";
import { AutoProbe, ProbeButton } from "./probe-button";
import { VoiceSamplesButton } from "./voice-samples-button";
import { listVoiceSamples, missingSamples, SAMPLE_TEXT } from "@/pipeline/voice-samples";
import { SettingsForm } from "./settings-form";
import { GEMINI_IMAGE_OPTIONS, GEMINI_VIDEO_OPTIONS } from "@/pipeline/providers/gemini";
import { PromptForm } from "../channels/[slug]/settings/idea-settings-forms";
import { PROMPT_MAX, promptHistory, SCRIPT_COMMON_PROMPT_KEY } from "@/pipeline/prompts";

export const dynamic = "force-dynamic";

const PROBE_STATE_LABELS: Record<ProbeState, string> = {
  pending: "갱신 대기",
  running: "갱신 중",
  done: "완료",
  failed: "실패",
};

const COST_TYPE_LABELS: Record<string, string> = {
  tokens: "토큰",
  web_search: "웹 검색",
  code_execution: "코드 실행",
  session_usage: "세션",
};

export default async function SettingsPage() {
  await requireSession();
  const samples = await listVoiceSamples();
  const missingVoices = missingSamples(samples);
  const [settings, probe, lastSuccess, costStatus, costDays, actual, calculated, account, commonGuide] = await Promise.all([
    getSettings(),
    latestProbe(),
    latestSuccessfulProbe(),
    getCostStatus(),
    recentCosts(7),
    monthlyActualCost(),
    scriptCostSince(utcMonthStart()),
    getManyMotionsAccount(),
    promptHistory(SCRIPT_COMMON_PROMPT_KEY),
  ]);
  const busy = isProbeBusy(probe);
  const availability = dispatchAvailability();
  // 목록이 없거나 하루 넘게 지났으면 화면을 여는 순간 자동으로 다시 가져온다(프로덕션에서만).
  const autoRefresh = availability.ok && needsRefresh(probe, lastSuccess);
  const catalog = lastSuccess?.catalog ?? { video: [], image: [], audio: [], other: {} };
  const claude = lastSuccess?.claudeModels;
  const claudeOptions: ModelOption[] = Array.isArray(claude)
    ? claude.map((model) => ({ id: model.id, label: model.label, vertical: null, fiveSeconds: null, detail: "" }))
    : [];
  const tools = lastSuccess?.tools ?? [];
  // 비워 두면(자동) 추천 모델을 쓴다. 어떤 모델인지 드롭다운 첫 줄에 보여 준다.
  const auto = (option: ModelOption | null) => (option ? `자동 · 추천: ${option.label}` : "선택 안 함");
  const claudeDefault = (id: string) =>
    claudeOptions.find((option) => option.id === id) ??
    ({ id, label: id, vertical: null, fiveSeconds: null, detail: "" } as ModelOption);
  const scriptRecommended = claudeDefault(DEFAULT_SCRIPT_MODEL);
  const assistRecommended = claudeDefault(DEFAULT_ASSIST_MODEL);
  const video = recommendedOption("video", catalog.video);
  const image = recommendedOption("image", catalog.image);
  // 내레이션 목소리는 음성 모델의 제공처(Google Chirp 3 HD 기본 / ElevenLabs) 것과 맞춰 고른다(저장할 때 검사).
  const option = (id: string, label: string): ModelOption => ({ id, label, vertical: null, fiveSeconds: null, detail: "" });
  const voiceOptions = VOICES.map((voice) => option(voice.id, voiceLabel(voice)));
  const voiceModelOptions = VOICE_MODELS.map((model) => option(model.id, model.label));
  const defaultVoice = voiceOptions.find((voice) => voice.id === DEFAULT_VOICE_ID) ?? null;
  const defaultVoiceModel = voiceModelOptions.find((model) => model.id === DEFAULT_VOICE_MODEL) ?? null;

  return (
    <>
      <AutoProbe enabled={autoRefresh} />
      <AutoRefresh active={busy || autoRefresh} />
      <h1>설정</h1>

      <section>
        <h2>생성 설정</h2>
        <p className="muted small">
          {lastSuccess
            ? `모델 목록: ${formatDateTime(lastSuccess.updatedAt)} 기준 (매일 자동 갱신)`
            : busy || autoRefresh
              ? "모델 목록을 처음 가져오는 중입니다. 1~2분 뒤 자동으로 표시됩니다."
              : "모델 목록이 아직 없습니다."}
        </p>
        <SettingsForm
          monthlyCreditLimit={settings.monthlyCreditLimit}
          fields={[
            {
              name: "scriptModel",
              label: "대본 모델 (Claude, 기획안을 고른 뒤 조사·대본 쓰기)",
              value: settings.scriptModel ?? "",
              options: claudeOptions,
              recommended: scriptRecommended.id,
              emptyLabel: auto(scriptRecommended),
            },
            {
              name: "assistModel",
              label: "보조 모델 (Claude, 추천·스토리 후보·하박 제목·이미지 프롬프트)",
              value: settings.assistModel ?? "",
              options: claudeOptions,
              recommended: assistRecommended.id,
              emptyLabel: auto(assistRecommended),
            },
            {
              name: "videoModel",
              label: "영상 모델 (텍스트→영상, 5초 장면 2개)",
              value: settings.videoModel ?? "",
              options: [...GEMINI_VIDEO_OPTIONS, ...catalog.video],
              recommended: video?.id ?? null,
              emptyLabel: auto(video),
            },
            {
              name: "imageModel",
              label: "이미지 모델 (텍스트→이미지, 장면 2개)",
              value: settings.imageModel ?? "",
              options: [...GEMINI_IMAGE_OPTIONS, ...catalog.image],
              recommended: image?.id ?? null,
              emptyLabel: auto(image),
            },
            {
              name: "voice",
              label: "기본 목소리 (내레이션, 쇼츠마다 바꿀 수 있음)",
              value: settings.voice ?? "",
              options: voiceOptions,
              recommended: DEFAULT_VOICE_ID,
              emptyLabel: auto(defaultVoice),
            },
            {
              name: "voiceModel",
              label: "음성 모델 (내레이션)",
              value: settings.voiceModel ?? "",
              options: voiceModelOptions,
              recommended: DEFAULT_VOICE_MODEL,
              emptyLabel: auto(defaultVoiceModel),
            },
          ]}
        />
        <p className="muted small">
          ★ 는 가성비 추천 모델입니다. &quot;자동&quot; 으로 두면 목록이 바뀌어도 추천 모델을 따라갑니다.
        </p>
        {!Array.isArray(claude) && claude?.error ? (
          <p className="warn small">Claude 모델 목록을 가져오지 못했습니다: {claude.error}</p>
        ) : null}
      </section>

      <section id="script-common" className="stack">
        <h2>대본 공통 지침 (모든 채널)</h2>
        <p className="muted small">
          모든 채널의 대본(내레이션)을 쓸 때 Claude 에게 함께 주는 지시입니다. 채널마다 다른 것은 각 채널 설정의 &ldquo;대본
          지침&rdquo;에, 쇼츠마다 다른 것은 &ldquo;제작 방향&rdquo;에 적으세요. 근거 있는 내용만 쓰기·근거 없는 주장은 반박하지
          말고 빼기·장면 사이 흐름 잇기 같은 기본 규칙은 앱에 이미 들어 있습니다. 하박(음악) 채널에는 들어가지 않습니다.
        </p>
        <PromptForm
          promptKey={SCRIPT_COMMON_PROMPT_KEY}
          label="공통 지침"
          hint="예: 한 문장은 짧게, 존댓말(~해요)로. 마지막 장면은 시청자에게 남길 한 줄 정리로 끝내기."
          body={commonGuide[0]?.body ?? ""}
          history={commonGuide.map((item) => ({
            version: item.version,
            body: item.body,
            savedAt: formatDateTime(item.createdAt),
          }))}
          max={PROMPT_MAX}
        />
      </section>

      <section id="voice-samples">
        <h2>목소리 미리 듣기 (Google Chirp 3 HD)</h2>
        <p className="muted small">모든 목소리가 같은 문장을 읽습니다: &ldquo;{SAMPLE_TEXT}&rdquo;</p>
        {missingVoices.length ? (
          <>
            <VoiceSamplesButton
              disabled={!availability.ok}
              label={`샘플 만들기 (${missingVoices.length}개 · ${(missingVoices.length * SAMPLE_TEXT.length).toLocaleString("ko-KR")}자, Google 무료 한도 안)`}
            />
            {availability.ok ? null : <p className="warn small">{availability.reason}</p>}
          </>
        ) : null}
        {samples.size ? (
          <details>
            <summary>목소리 {samples.size}개 들어 보기</summary>
            <ul className="narrations">
              {VOICES.filter((voice) => samples.has(voice.id)).map((voice) => (
                <li key={voice.id}>
                  <div className="small">{voiceLabel(voice)}</div>
                  <audio controls preload="none" src={samples.get(voice.id)!.url} />
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </section>

      <section id="manymotions-credits">
        <h2>ManyMotions 크레딧</h2>
        {account?.credits != null ? (
          <p>
            잔여 <strong>{account.credits.toLocaleString("ko-KR")}</strong> 크레딧
            {"credits_used_this_period" in account.fields && "credits_total_this_period" in account.fields
              ? ` · 이번 결제 기간 사용 ${account.fields.credits_used_this_period.toLocaleString("ko-KR")} / ${account.fields.credits_total_this_period.toLocaleString("ko-KR")}`
              : ""}
            <br />
            <span className="muted small">
              {account.fetchedAt ? `${formatDateTime(account.fetchedAt)} 조회` : ""} · 응답의 <code>{account.creditsField}</code>{" "}
              값 · 모델 목록과 함께 매일 갱신. 아래 &quot;이번 달 사용&quot; 은 이 파이프라인이 쓴 크레딧만 센 값입니다.
            </span>
          </p>
        ) : (
          <p className="muted small">
            {account
              ? "잔여 크레딧을 아직 알아내지 못했습니다."
              : '아직 조회한 적이 없습니다. 아래 "지금 새로 가져오기" 를 누르세요.'}
          </p>
        )}
        {account?.message ? (
          <p className={`${account.state === "failed" ? "error" : "warn"} small prewrap`}>
            {account.state === "failed" ? `마지막 조회 실패(${formatDateTime(account.checkedAt)}): ` : ""}
            {account.message}
          </p>
        ) : null}
        {account && Object.keys(account.fields).length ? (
          <details>
            <summary className="small">응답의 숫자 필드</summary>
            <ul className="small">
              {Object.entries(account.fields).map(([path, value]) => (
                <li key={path}>
                  <code>{path}</code>: {value.toLocaleString("ko-KR")}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </section>

      <section id="costs">
        <h2>Claude 실제 비용</h2>
        {actual ? (
          <p>
            이번 달(UTC) 실제 <strong>{formatUsd(actual.usd)}</strong> · 대본 계산값 {formatUsd(calculated.total)} (
            {calculated.runs}회)
            <br />
            <span className="muted small">
              {formatDateTime(actual.fetchedAt)} 조회 · 요청 후 보통 5분 안에 반영되고, 모델 목록과 함께 매일 갱신됩니다.
            </span>
          </p>
        ) : (
          <p className="muted small">아직 실제 비용을 가져온 적이 없습니다.</p>
        )}
        {costStatus?.state === "failed" ? (
          <p className="error small prewrap">
            마지막 조회 실패({formatDateTime(costStatus.updatedAt)}): {costStatus.message}
          </p>
        ) : null}
        {!costStatus || costStatus.state !== "ok" ? (
          <div className="callout small">
            <strong>연결 방법</strong>
            <ol>
              <li>Claude Console 이 조직 계정이어야 합니다(Settings → Organization). 개인 계정은 Admin 키를 만들 수 없습니다.</li>
              <li>
                조직의 admin 역할로{" "}
                <a href="https://platform.claude.com/settings/admin-keys" target="_blank" rel="noreferrer">
                  Claude Console &gt; Settings &gt; Admin keys
                </a>
                에서 Admin 키(sk-ant-admin01-…)를 만듭니다. 일반 API 키(sk-ant-api03-…)로는 조회할 수 없습니다(403).
              </li>
              <li>
                GitHub 저장소 → Settings → Secrets and variables → Actions 에 <code>ANTHROPIC_ADMIN_KEY</code> 로
                등록합니다(채팅에 붙이지 마세요).
              </li>
              <li>
                선택: 이 프로젝트 키를 별도 워크스페이스에 두었다면 Variables 에 <code>ANTHROPIC_COST_WORKSPACE_ID</code>
                (wrkspc_…)를 넣으면 그 워크스페이스 비용만 셉니다.
              </li>
              <li>아래 &quot;지금 새로 가져오기&quot; 를 누르면 1~2분 뒤 표시됩니다.</li>
            </ol>
          </div>
        ) : null}
        {costDays.length ? (
          <details>
            <summary className="small">최근 {costDays.length}일 (UTC 날짜)</summary>
            <ul className="small">
              {costDays.map((day) => (
                <li key={day.day}>
                  {day.day}: <strong>{formatUsd(day.usd)}</strong>
                  {day.breakdown.length ? (
                    <span className="muted">
                      {" — "}
                      {day.breakdown
                        .map((part) => `${part.model ?? COST_TYPE_LABELS[part.costType] ?? part.costType} ${formatUsd(part.usd)}`)
                        .join(" · ")}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </section>

      <section>
        <h2>모델 목록 갱신</h2>
        {probe ? (
          <p className="small">
            마지막 갱신: <strong>{PROBE_STATE_LABELS[probe.state]}</strong> · {formatDateTime(probe.updatedAt)}
            {probe.runUrl ? (
              <>
                {" · "}
                <a href={probe.runUrl} target="_blank" rel="noreferrer">
                  실행 기록
                </a>
              </>
            ) : null}
          </p>
        ) : null}
        {probe?.state === "failed" && probe.error ? <p className="error prewrap small">{probe.error}</p> : null}
        <ProbeButton disabled={busy || !availability.ok} label={busy ? "갱신 중…" : "지금 새로 가져오기"} />
        {availability.ok ? null : <p className="warn small">{availability.reason}</p>}
      </section>

      {lastSuccess ? (
        <section>
          <details>
            <summary>ManyMotions 도구 {tools.length}개 (이름·필수 입력)</summary>
            <ul className="small">
              {tools.map((tool) => (
                <li key={tool.name}>
                  <code>{tool.name}</code>
                  {tool.inputSchema?.required?.length ? ` — 필수: ${tool.inputSchema.required.join(", ")}` : ""}
                  {tool.description ? <div className="muted">{tool.description.split("\n")[0]}</div> : null}
                </li>
              ))}
            </ul>
          </details>
          {Object.keys(catalog.other).length ? (
            <details>
              <summary>기타 목록 ({Object.keys(catalog.other).join(", ")})</summary>
              <ul className="small">
                {Object.entries(catalog.other).flatMap(([key, options]) =>
                  options.map((option) => (
                    <li key={`${key}-${option.id}`}>
                      <code>{option.id}</code> {option.label}
                    </li>
                  )),
                )}
              </ul>
            </details>
          ) : null}
          <details>
            <summary>응답 원문</summary>
            <pre className="raw">{JSON.stringify(lastSuccess.listings, null, 2)}</pre>
          </details>
        </section>
      ) : null}
    </>
  );
}
