import { describe, it, expect } from "vitest";
import { TOPIC_REDIRECTS, topicRedirectRules } from "./topic-redirects";
import { getTopicBySlug } from "./topics";

// Merged topics keep their old URLs alive (bookmarks, external links, search
// engines) by redirecting to the topic that absorbed them.
describe("topic redirects", () => {
  it.each(Object.entries(TOPIC_REDIRECTS))("%s points at a topic that exists (%s)", (_from, to) => {
    expect(getTopicBySlug(to)).toBeDefined();
  });

  // A redirect from a live slug would make that topic unreachable.
  it.each(Object.keys(TOPIC_REDIRECTS))("%s is no longer a topic of its own", (from) => {
    expect(getTopicBySlug(from)).toBeUndefined();
  });

  it("never chains one redirect into another", () => {
    for (const to of Object.values(TOPIC_REDIRECTS)) {
      expect(TOPIC_REDIRECTS[to]).toBeUndefined();
    }
  });

  it("builds permanent server redirects for every old topic URL", () => {
    expect(topicRedirectRules()["/topic/la-logica"]).toEqual({
      redirect: { to: "/topic/logica", status: 301 },
    });
    expect(Object.keys(topicRedirectRules())).toHaveLength(Object.keys(TOPIC_REDIRECTS).length);
  });
});
