import { clipScore } from "@/pipeline/clips/select";
import type { ClipCandidate, ClipSourceId } from "@/pipeline/clips/types";

// 검색 결과가 검색어의 새(대상)와 맞는지 제목으로 본다. 소스는 검색어의 낱말 하나만 맞아도 결과를 주기 때문에
// 크기·방향 점수(clipScore)로만 줄을 세우면 "yellow eyed penguin" 에 고양이나 다른 펭귄이 먼저 나온다(2026-12-24 #33·#40).
//   2 = 이름이 모두 맞음(yellow eyed penguin) · 1 = 같은 무리(penguin) · 0 = 관계없음
// 제목이 틀린 사진(범고래에 "Chinstrap Penguin")은 여기서 못 거른다. 장면 모두 새로 찾기는 사진을 보고 고른다(scene-search.ts).

/** 대상이 아니라 행동을 뜻하는 낱말. 검색어 어디에 있어도 이름으로 치지 않는다. */
export const ACTION_WORDS = new Set([
  "bird", "diving", "building", "nest", "murmuration", "hunting", "camouflage", "using", "tools", "sliding",
  "hovering", "dust", "bath", "carrying", "fish", "drilling", "baby", "first", "flight", "catching", "migration",
  "fishing", "dancing", "preening", "takeoff", "swimming", "bathing", "feeding", "courtship", "display", "flock",
]);

/** 이름 뒤에 붙는 배경·구도 낱말. 이름에도 쓰여서(snow goose, tree swallow) 검색어 끝에 있을 때만 뗀다. */
const TRAILING_WORDS = new Set([
  "birds", "flying", "standing", "perched", "perching", "sitting", "walking", "eating", "drinking", "sipping", "singing", "colony",
  "flower", "flowers", "nectar", "water", "snow", "ice", "sky", "tree", "branch", "garden", "beach", "sea", "ocean", "forest", "rocks", "grass",
  "face", "head", "eyes", "eye", "beak", "wings", "wing", "feathers", "portrait", "close", "closeup", "close-up", "up", "slow", "motion",
  "red", "pink", "yellow", "white", "blue", "green", "orange", "purple",
]);
const PREPOSITIONS = new Set(["in", "on", "at", "with", "near", "of", "by", "and", "from", "over", "under", "to", "while"]);

/** 새 이름이 들어 있어도 새가 아니거나 실제 모습이 아닌 것(hummingbird hawk-moth, 인형, 그림, 실사풍 합성). 검색어에 있으면 거르지 않는다. */
const OFF_SUBJECT = new Set([
  "moth", "hawkmoth", "clearwing", "toy", "plush", "statue", "sculpture", "stamp", "logo", "illustration", "drawing", "painting",
  "cartoon", "animation", "stopmotion", "photorealistic", "puppet", "costume", "podcast", "icon", "badge", "roadsign",
  "skeleton", "specimen", "taxidermy",
]);

/** 이름으로 찾은 관찰 자료라 제목(종 이름)에 검색어(무리 이름)가 없어도 맞는 소스. 조류만 찾을 때 믿는다. */
const TAXON_SOURCES: readonly ClipSourceId[] = ["inaturalist", "gbif"];

const tokens = (text: string) => text.toLowerCase().replace(/['’]/g, "").match(/[a-z]+/g) ?? [];
const stem = (word: string) => (word.length > 3 ? word.replace(/([^s])s$/, "$1") : word);
/** 낱말 시작이 맞는가("owl" 은 "owls" 와 맞고 "bowl" 과는 맞지 않는다). */
const includesWord = (title: string[], word: string) => title.some((token) => token.startsWith(stem(word)));

/** 검색어에서 대상 이름만: "king penguin face" → "king penguin", "hummingbird hovering flower" → "hummingbird". */
export function subjectOf(query: string): string {
  let words = query.trim().toLowerCase().split(/\s+/);
  const cut = words.findIndex((word, index) => index > 0 && PREPOSITIONS.has(word));
  if (cut > 0) words = words.slice(0, cut);
  words = words.filter((word) => word && !ACTION_WORDS.has(word));
  while (words.length && TRAILING_WORDS.has(words.at(-1)!)) words.pop();
  return words.join(" ");
}

/** 같은 무리를 가리키는 낱말(이름의 마지막 낱말): "yellow-eyed penguin" → "penguin". */
export function groupWords(queries: string[]): string[] {
  return [...new Set(queries.flatMap((query) => tokens(subjectOf(query)).slice(-1)).map(stem))].filter((word) => word.length > 2);
}

export function relevance(clip: Pick<ClipCandidate, "source" | "title" | "license">, queries: string[]): 0 | 1 | 2 {
  const title = tokens(clip.title);
  const asked = queries.flatMap(tokens);
  if (title.some((word) => OFF_SUBJECT.has(stem(word)) && !includesWord(asked, word))) return 0;
  const names = queries.map((query) => tokens(subjectOf(query))).filter((words) => words.length);
  if (!names.length) return 1;
  if (names.some((words) => words.every((word) => includesWord(title, word)))) return 2;
  if (names.some((words) => includesWord(title, words.at(-1)!))) return 1;
  return TAXON_SOURCES.includes(clip.source) && isBirdRecord(clip) ? 1 : 0;
}

/** 분류가 조류로 확인된 관찰 자료인가. */
export function isBirdRecord(clip: Pick<ClipCandidate, "license">): boolean {
  return clip.license.raw.iconic_taxon_name === "Aves" || clip.license.raw.class === "Aves";
}

/** 관계없는 것을 빼고, 이름이 맞는 것 → 행동·배경 낱말까지 맞는 것 → 크기·방향 순으로 세운다. */
export function rankClips<T extends ClipCandidate>(clips: T[], queries: string[]): T[] {
  const names = new Set(queries.flatMap((query) => tokens(subjectOf(query))));
  const extras = [...new Set(queries.flatMap(tokens))].filter((word) => word.length > 2 && !names.has(word) && word !== "bird");
  return clips
    .map((clip) => ({
      clip,
      match: relevance(clip, queries),
      extra: extras.some((word) => includesWord(tokens(clip.title), word)) ? 1 : 0,
    }))
    .filter((item) => item.match > 0)
    .sort((a, b) => b.match - a.match || b.extra - a.extra || clipScore(b.clip) - clipScore(a.clip))
    .map((item) => item.clip);
}

/** 위에서부터 limit 개를 고르되 한 소스에 몰리지 않게 번갈아 고른다(같은 관련도 안에서). */
export function shortlist<T extends ClipCandidate>(ranked: T[], queries: string[], limit: number): T[] {
  const picked: T[] = [];
  for (const level of [2, 1]) {
    const queues = new Map<string, T[]>();
    for (const clip of ranked) {
      if (relevance(clip, queries) === level) queues.set(clip.source, [...(queues.get(clip.source) ?? []), clip]);
    }
    while (picked.length < limit && [...queues.values()].some((queue) => queue.length)) {
      for (const queue of queues.values()) {
        const clip = queue.shift();
        if (clip && picked.length < limit) picked.push(clip);
      }
    }
  }
  return picked;
}
