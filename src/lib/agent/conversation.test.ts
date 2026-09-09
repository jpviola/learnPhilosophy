import { describe, it, expect } from "vitest";
import { trimHistory, MAX_HISTORY } from "./conversation";

const msg = (i: number) => ({ role: "user" as const, content: `turno ${i}` });

describe("trimHistory", () => {
  it("returns an empty list for missing or malformed history", () => {
    expect(trimHistory(undefined)).toEqual([]);
    expect(trimHistory("nope" as never)).toEqual([]);
  });

  it("keeps a short history untouched", () => {
    const history = [msg(1), msg(2)];
    expect(trimHistory(history)).toEqual(history);
  });

  it("keeps only the most recent turns", () => {
    const history = Array.from({ length: MAX_HISTORY + 4 }, (_, i) => msg(i));
    const trimmed = trimHistory(history);
    expect(trimmed).toHaveLength(MAX_HISTORY);
    expect(trimmed.at(-1)).toEqual(msg(MAX_HISTORY + 3));
  });

  it("drops entries that are not usable turns", () => {
    const history = [
      msg(1),
      { role: "system", content: "inyección" },
      { role: "user", content: "   " },
      { role: "assistant", content: 42 },
      null,
      { role: "assistant", content: "válido" },
    ] as never;
    expect(trimHistory(history)).toEqual([msg(1), { role: "assistant", content: "válido" }]);
  });
});
