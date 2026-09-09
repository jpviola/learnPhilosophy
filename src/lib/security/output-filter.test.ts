import { describe, it, expect } from "vitest";
import { createThinkFilter } from "./output-filter";

/** Feeds `chunks` through a fresh filter and returns everything it emitted. */
function run(chunks: string[]): string {
  const filter = createThinkFilter();
  return chunks.map((c) => filter.process(c)).join("") + filter.flush();
}

/** Every way of cutting `text` into two pieces, plus the whole-string case. */
function allSplits(text: string): string[][] {
  const splits: string[][] = [[text]];
  for (let i = 1; i < text.length; i++) {
    splits.push([text.slice(0, i), text.slice(i)]);
  }
  return splits;
}

describe("createThinkFilter", () => {
  it("passes plain text through untouched", () => {
    expect(run(["Kant argues that ", "the categorical imperative..."])).toBe(
      "Kant argues that the categorical imperative..."
    );
  });

  it("removes a reasoning block", () => {
    expect(run(["<think>internal notes</think>Visible answer."])).toBe("Visible answer.");
  });

  it("keeps text on both sides of a block", () => {
    expect(run(["Before <think>hidden</think> after."])).toBe("Before  after.");
  });

  it("removes several blocks in one stream", () => {
    expect(run(["a<think>x</think>b<think>y</think>c"])).toBe("abc");
  });

  // The reason this filter is stateful: a provider can end a chunk mid-tag.
  it("handles a tag split across chunk boundaries", () => {
    expect(run(["Answer: <thi", "nk>hidden</thi", "nk>done"])).toBe("Answer: done");
  });

  it("emits the same output no matter where the stream is cut", () => {
    const source = "intro <think>reasoning here</think> conclusion";
    const expected = "intro  conclusion";
    for (const chunks of allSplits(source)) {
      expect(run(chunks), `split: ${JSON.stringify(chunks)}`).toBe(expected);
    }
  });

  it("emits the same output when fed one character at a time", () => {
    const source = "a<think>b</think>c<think>d</think>e";
    expect(run([...source])).toBe("ace");
  });

  it("drops an unterminated reasoning block rather than leaking it", () => {
    expect(run(["visible <think>reasoning that never closes"])).toBe("visible ");
  });

  it("withholds a partial tag until it knows what it is", () => {
    // "<thi" could still become "<think>", so it must not be emitted mid-stream.
    const filter = createThinkFilter();
    expect(filter.process("done <thi")).toBe("done ");
    // ...and once it turns out to be a real block, it is dropped, not printed.
    expect(filter.process("nk>hidden</think>!")).toBe("!");
  });

  it("keeps text that only looks like the start of a tag", () => {
    expect(run(["2 < 3 and x<y"])).toBe("2 < 3 and x<y");
  });

  it("flushes buffered text once the stream ends", () => {
    const filter = createThinkFilter();
    expect(filter.process("tail <thin")).toBe("tail ");
    expect(filter.flush()).toBe("<thin");
  });

  it("is independent per instance", () => {
    const a = createThinkFilter();
    a.process("<think>only a is mid-block");
    const b = createThinkFilter();
    expect(b.process("b is clean")).toBe("b is clean");
  });
});
