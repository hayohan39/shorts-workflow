import {
  AUTO_MIN_SCENES,
  autoMaxScenes,
  DEFAULT_LENGTH_RANGE,
  fitTargetSeconds,
  guideSeconds,
  lengthRules,
  targetOptions,
  type LengthRange,
} from "@/pipeline/script/schema";

/** 영상 길이(초) 고르기. 채널 길이 범위(최소~최대) 안에서 고르고, "자동"(빈 값)이면 적정 길이 안팎으로 Claude 가 정한다. 길이마다 장면 수가 정해진다. */
export function LengthSelect({
  name = "targetSeconds",
  label = "영상 길이",
  defaultValue,
  onChange,
  hint,
  scenes = true,
  range = DEFAULT_LENGTH_RANGE,
}: {
  name?: string;
  label?: string;
  /** null = 자동 */
  defaultValue: number | null;
  /** 채널 설정에서 범위를 바꿔도 방금 고른 기본값을 유지한다. */
  onChange?: (seconds: number | null) => void;
  hint: string;
  /** 길이마다 장면 수를 같이 보여 줄지. */
  scenes?: boolean;
  /** 채널 길이 범위 */
  range?: LengthRange;
}) {
  const guide = guideSeconds(range);
  const selected = fitTargetSeconds(defaultValue, range) ?? "";
  return (
    <label className="field">
      <span>{label}</span>
      <select
        name={name}
        defaultValue={onChange ? undefined : selected}
        value={onChange ? selected : undefined}
        onChange={onChange && ((event) => onChange(event.target.value ? Number(event.target.value) : null))}
      >
        <option value="">
          자동 (보통 {range.target}초 안팎 · {guide[0]}~{guide[1]}초
          {scenes ? ` · 장면 ${AUTO_MIN_SCENES}~${autoMaxScenes(range)}개` : ""})
        </option>
        {targetOptions(range).map((seconds) => (
          <option key={seconds} value={seconds}>
            {seconds}초{scenes ? ` · 장면 ${lengthRules(seconds).minScenes}개` : ""}
          </option>
        ))}
      </select>
      <small className="muted">{hint}</small>
    </label>
  );
}
