import { describe, it, expect } from "vitest";
import { TOOLS, executeTool, dedupeActions } from "./registry";

describe("TOOLS", () => {
  it("declares a well-formed schema for every tool", () => {
    for (const tool of TOOLS) {
      expect(tool.name).toMatch(/^[a-z_]+$/);
      expect(tool.description.length).toBeGreaterThan(20);
      expect(tool.parameters.type).toBe("object");
      for (const required of tool.parameters.required) {
        expect(Object.keys(tool.parameters.properties)).toContain(required);
      }
    }
  });

  it("exposes a tool for reading topic material", () => {
    expect(TOOLS.map((t) => t.name)).toContain("get_topic_content");
  });
});

describe("executeTool", () => {
  it("searches the library", () => {
    const { result, actions } = executeTool("search_topics", { query: "kant" });
    expect(Array.isArray(result)).toBe(true);
    expect(actions.some((a) => a.slug === "kant")).toBe(true);
  });

  // Without this the agent can name topics but never read them, which is how
  // the global chat answered from the model's memory instead of the library.
  it("returns real passages of a topic, not just its title", () => {
    const { result } = executeTool("get_topic_content", {
      slug: "kant",
      query: "imperativo categórico",
    }) as { result: { slug: string; name: string; passages: string[] } };

    expect(result.slug).toBe("kant");
    expect(result.passages.length).toBeGreaterThan(0);
    expect(result.passages.join(" ")).toMatch(/imperativo/i);
  });

  it("surfaces the topic it read as a navigation action", () => {
    const { actions } = executeTool("get_topic_content", { slug: "platon", query: "ideas" });
    expect(actions).toEqual([{ type: "topic", slug: "platon", name: expect.any(String) }]);
  });

  it("trims to a few passages instead of dumping the whole file", () => {
    const { result } = executeTool("get_topic_content", {
      slug: "kant",
      query: "imperativo categórico",
    }) as { result: { passages: string[] } };
    expect(result.passages.length).toBeLessThanOrEqual(3);
  });

  it("reports a missing topic instead of throwing", () => {
    const { result, actions } = executeTool("get_topic_content", {
      slug: "no-existe",
      query: "x",
    });
    expect(result).toHaveProperty("error");
    expect(actions).toEqual([]);
  });

  it("survives missing arguments", () => {
    expect(() => executeTool("get_topic_content", {})).not.toThrow();
    expect(() => executeTool("search_topics", {})).not.toThrow();
    expect(() => executeTool("build_learning_path", {})).not.toThrow();
  });

  it("reports an unknown tool name", () => {
    expect(executeTool("drop_database", {}).result).toHaveProperty("error");
  });

  it("builds a learning path around a topic", () => {
    const { result } = executeTool("build_learning_path", { slug: "kant" }) as {
      result: { slug: string; role: string }[];
    };
    expect(result.some((s) => s.role === "focus" && s.slug === "kant")).toBe(true);
  });
});

describe("dedupeActions", () => {
  it("keeps one action per topic and a single path", () => {
    const deduped = dedupeActions([
      { type: "topic", slug: "kant", name: "Kant" },
      { type: "topic", slug: "kant", name: "Kant" },
      { type: "path", steps: [] },
      { type: "path", steps: [] },
      { type: "topic", slug: "platon", name: "Platón" },
    ]);
    expect(deduped.filter((a) => a.type === "topic")).toHaveLength(2);
    expect(deduped.filter((a) => a.type === "path")).toHaveLength(1);
  });
});
