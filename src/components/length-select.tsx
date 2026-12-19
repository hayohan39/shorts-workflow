import {
  AUTO_GUIDE_SECONDS,
  AUTO_MAX_SCENES,
  AUTO_MIN_SCENES,
  fitTargetSeconds,
  lengthRules,
  TARGET_SECONDS,
} from "@/pipeline/script/schema";

/** 영상 길이(초) 고르기. "자동"(빈 값)이면 주제·컨셉에 맞게 Claude 가 정한다(보통 30초 안팎, 50초까지). 길이마다 장면 수가 정해진다. */
export function LengthSelect({
  name = "targetSeconds",
  label = "영상 길이",
  defaultValue,
  hint,
  scenes = true,
}: {
  name?: string;
  label?: string;
  /** null = 자동 */
  defaultValue: number | null;
  hint: string;
  /** 길이마다 장면 수를 같이 보여 줄지. */
  scenes?: boolean;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <select name={name} defaultValue={fitTargetSeconds(defaultValue ?? null) ?? ""}>
        <option value="">
          자동 (주제에 맞게 · 보통 {AUTO_GUIDE_SECONDS[0]}~{AUTO_GUIDE_SECONDS[1]}초
          {scenes ? ` · 장면 ${AUTO_MIN_SCENES}~${AUTO_MAX_SCENES}개` : ""})
        </option>
        {TARGET_SECONDS.map((seconds) => (
          <option key={seconds} value={seconds}>
            {seconds}초{scenes ? ` · 장면 ${lengthRules(seconds).minScenes}개` : ""}
          </option>
        ))}
      </select>
      <small className="muted">{hint}</small>
    </label>
  );
}
