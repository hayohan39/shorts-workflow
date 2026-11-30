import { describe, expect, it } from "vitest";
import { buildSongTitleMessage, checkSongTitle, SONG_TITLE_MAX, SONG_TITLE_SYSTEM, writeSongTitle } from "@/pipeline/music/title";
import type { SendMessage } from "@/pipeline/script/generate";

const reply = (input: object, id = "t1") =>
  ({
    model: "claude-haiku-5-5",
    stop_reason: "tool_use",
    usage: { input_tokens: 400, output_tokens: 80 },
    content: [{ type: "tool_use", id, name: "submit_song", input }],
  }) as unknown as Awaited<ReturnType<SendMessage>>;

function fakeSend(responses: Awaited<ReturnType<SendMessage>>[]) {
  const calls: Parameters<SendMessage>[0][] = [];
  const send: SendMessage = async (params) => {
    calls.push(structuredClone(params));
    const next = responses.shift();
    if (!next) throw new Error("예상하지 못한 호출");
    return next;
  };
  return { send, calls };
}

const request = { lyrics: "떡볶이 한 접시 주세요\n매콤달콤 오늘도", fileName: "suno_track_0193.mp3", durationSeconds: 75 };

describe("하박 제목·컨셉 짓기", () => {
  it("가사·파일 이름·길이를 보내고, 유머·재치 있는 제목을 요청한다", () => {
    expect(buildSongTitleMessage(request)).toBe(
      "파일 이름: suno_track_0193.mp3\n길이: 1분 15초\n\n가사:\n떡볶이 한 접시 주세요\n매콤달콤 오늘도",
    );
    expect(SONG_TITLE_SYSTEM).toContain("유머 있고 재치 있게");
  });

  it("채널 지침·이번 곡 제작 방향이 있으면 가사 앞에 넣는다(없으면 넣지 않는다)", () => {
    const message = buildSongTitleMessage({ ...request, guide: "말장난 제목", direction: "겨울밤 분위기" });
    expect(message).toContain("채널 지침:\n말장난 제목");
    expect(message).toContain("이번 곡 제작 방향:\n겨울밤 분위기");
    expect(message.indexOf("이번 곡 제작 방향")).toBeLessThan(message.indexOf("가사:"));
    expect(buildSongTitleMessage({ ...request, guide: " ", direction: "" })).not.toContain("채널 지침");
  });

  it("빈 값·너무 긴 제목을 고칠 것으로 돌려준다", () => {
    expect(checkSongTitle({ title: " ", concept: "x" })).toEqual(["title 이 비어 있습니다."]);
    expect(checkSongTitle({ title: "가".repeat(SONG_TITLE_MAX + 1), concept: "x" })[0]).toContain("이내로 줄이세요");
    expect(checkSongTitle({ title: "떡볶이 🌶️", concept: "밤의 분식집" })).toEqual([]);
  });

  it("형식이 틀리면 한 번 고쳐 받는다", async () => {
    const { send, calls } = fakeSend([
      reply({ title: "가".repeat(60), concept: "밤의 분식집" }),
      reply({ title: "떡볶이는 못 참지", concept: "밤의 분식집" }, "t2"),
    ]);
    const song = await writeSongTitle(request, { model: "claude-haiku-5-5", send });
    expect(song).toMatchObject({ title: "떡볶이는 못 참지", concept: "밤의 분식집", model: "claude-haiku-5-5" });
    expect(calls).toHaveLength(2);
    expect(JSON.stringify(calls[1].messages.at(-1))).toContain("고쳐서 다시 제출하세요");
  });
});
