import { describe, it, expect } from "vitest";
import { classifyIntent } from "./router";

describe("classifyIntent", () => {
  it.each(["hola", "hi", "Ciao!", "bonjour", "olá", "gracias", "thank you"])(
    "treats %j as a greeting (answered without an LLM call)",
    (q) => {
      expect(classifyIntent(q).intent).toBe("greeting");
    }
  );

  it("does not mistake a real question for a greeting", () => {
    expect(classifyIntent("hola, ¿qué es la ética para Aristóteles?").intent).not.toBe("greeting");
    expect(classifyIntent("¿Qué es el ser?").intent).toBe("question");
  });

  it("resolves an explicit navigation request to a topic", () => {
    const route = classifyIntent("llevame a Kant");
    expect(route.intent).toBe("navigate");
    expect(route.topicSlug).toBe("kant");
  });

  it.each(["open stoicism", "mostrame Platón", "go to Kant"])(
    "recognises the navigation phrasing %j",
    (q) => {
      const route = classifyIntent(q);
      expect(route.intent).toBe("navigate");
      expect(route.topicSlug).toBeDefined();
    }
  );

  it("falls back to a question when the navigation target is unknown", () => {
    expect(classifyIntent("llevame a la filosofía cuántica de los hobbits").intent).toBe("question");
  });

  it("treats an ordinary question as a question", () => {
    expect(classifyIntent("¿En qué se diferencian Platón y Aristóteles?").intent).toBe("question");
  });
});
