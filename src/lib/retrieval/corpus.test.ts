import { describe, it, expect } from "vitest";
import { searchCorpus, formatPassages } from "./corpus";

// These run against the real compiled corpus (59 topics), which is what the
// tutor actually grounds on — a stubbed library would prove nothing about
// whether a question finds the right philosopher.

describe("searchCorpus", () => {
  it("finds the topic that answers a question, without being told where to look", () => {
    const hits = searchCorpus("¿Qué es el imperativo categórico?", 4);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.map((h) => h.slug)).toContain("kant");
  });

  it.each([
    ["¿Qué es una falacia lógica?", /falac/i],
    ["¿Qué decía Santo Tomás sobre la relación entre razón y fe?", /(tomas|aquino|razon|fe)/i],
    ["¿Cómo distingue Platón las Ideas de las cosas sensibles?", /(plat|idea)/i],
  ])("grounds %j in relevant material", (question, pattern) => {
    const hits = searchCorpus(question, 4);
    expect(hits.length).toBeGreaterThan(0);
    const joined = hits.map((h) => `${h.topicName} ${h.text}`).join(" ");
    expect(joined.normalize("NFD").replace(/[̀-ͯ]/g, "")).toMatch(pattern);
  });

  it("returns passages, not whole documents", () => {
    for (const hit of searchCorpus("¿Qué es la virtud?", 4)) {
      expect(hit.text.length).toBeLessThan(1500);
    }
  });

  it("respects the result limit", () => {
    expect(searchCorpus("filosofía", 2).length).toBeLessThanOrEqual(2);
    expect(searchCorpus("filosofía", 6).length).toBeLessThanOrEqual(6);
  });

  // One long article shouldn't fill every slot and hide the rest of the library.
  it("caps how many passages come from the same topic", () => {
    const hits = searchCorpus("¿Qué es la lógica y para qué sirve?", 6);
    const perTopic = new Map<string, number>();
    for (const h of hits) perTopic.set(h.slug, (perTopic.get(h.slug) ?? 0) + 1);
    for (const [slug, count] of perTopic) {
      expect(count, `${slug} took ${count} slots`).toBeLessThanOrEqual(2);
    }
  });

  it("ranks by score, best first", () => {
    const scores = searchCorpus("¿Qué es el alma según Aristóteles?", 5).map((h) => h.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
  });

  it("returns nothing for a query with no usable terms", () => {
    expect(searchCorpus("y de la que", 4)).toEqual([]);
    expect(searchCorpus("", 4)).toEqual([]);
  });

  it("returns nothing rather than noise for an unrelated question", () => {
    const hits = searchCorpus("zzzqqq wubbalubba", 4);
    expect(hits).toEqual([]);
  });
});

describe("formatPassages", () => {
  it("labels each passage with the topic it came from", () => {
    const block = formatPassages(searchCorpus("¿Qué es el imperativo categórico?", 2));
    expect(block).toMatch(/^\[.+\]\n/);
    expect(block.length).toBeGreaterThan(0);
  });

  it("renders an empty selection as an empty string", () => {
    expect(formatPassages([])).toBe("");
  });
});
