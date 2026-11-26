import { describe, it, expect } from "vitest";
import { buildOntologyGraph } from "./ontology";
import { getTopicBySlug } from "./topics";

// Related topics are typed by their slug. Hints written with accents
// ("tomás-de-aquino") never matched the real, accent-free slugs, so Aquinas,
// Augustine and the newer philosophers reached the tutor as plain "Concept"s.
function kindOf(fromSlug: string, relatedSlug: string): string | undefined {
  const topic = getTopicBySlug(fromSlug);
  if (!topic) throw new Error(`no topic ${fromSlug}`);
  return buildOntologyGraph(topic).entities.find(
    (e) => e.aliases?.includes(relatedSlug) && e.kind !== "Topic"
  )?.kind;
}

describe("related-topic typing", () => {
  it.each([
    ["razon-y-fe", "tomas-de-aquino"],
    ["neoplatonismo", "agustin-de-hipona"],
    ["platon", "socrates"],
    ["platon", "heraclito"],
    ["platon", "parmenides"],
    ["platon", "protagoras"],
    ["kant", "hegel"],
    ["kant", "hume"],
    ["hegel", "marx"],
    ["marx", "nietzsche"],
  ])("%s → %s is a Philosopher", (from, related) => {
    expect(kindOf(from, related)).toBe("Philosopher");
  });

  it.each([
    ["parmenides", "monoteismo"],
    ["platon", "los-sofistas"],
    ["aristoteles", "presocraticos"],
    ["kant", "racionalismo-y-empirismo"],
  ])("%s → %s is a School", (from, related) => {
    expect(kindOf(from, related)).toBe("School");
  });
});
