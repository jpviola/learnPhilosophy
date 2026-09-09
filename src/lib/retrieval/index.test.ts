import { describe, it, expect } from "vitest";
import { chunkMarkdown, tokenize, retrieve, retrieveContext } from "./index";

// Paragraphs are deliberately as long as real topic content: chunkMarkdown packs
// paragraphs together up to ~600 chars, so short fixtures collapse into one
// passage and would not exercise the ranking at all.
const PARAGRAPHS = [
  "Immanuel Kant nació en Königsberg en 1724 y allí pasó la totalidad de su vida, sin alejarse jamás más de unos pocos kilómetros de su ciudad natal. Formado en la tradición racionalista de Leibniz y Wolff, ejerció durante décadas como profesor antes de publicar, ya maduro, las obras que transformarían la filosofía moderna. Sus costumbres eran tan regulares que, según la anécdota, los vecinos ponían en hora sus relojes al verlo salir a caminar cada tarde.",
  "El imperativo categórico ordena obrar sólo según aquella máxima que puedas querer al mismo tiempo que se convierta en ley universal. A diferencia de los imperativos hipotéticos, que valen como medio para un fin deseado, éste manda de manera incondicionada y vale para todo ser racional. Kant ofrece además la formulación de la humanidad: tratar a las personas siempre como fin en sí mismas y nunca únicamente como medio para nuestros propósitos.",
  "La crítica de la razón distingue entre el fenómeno y el noúmeno: conocemos las cosas tal como se nos aparecen bajo las formas puras de la sensibilidad, el espacio y el tiempo, y no tal como son en sí mismas. Este giro copernicano invierte la relación tradicional entre sujeto y objeto, porque ya no es el conocimiento el que se rige por los objetos, sino los objetos los que deben ajustarse a las condiciones de nuestra facultad de conocer.",
  "La influencia posterior fue inmensa y marcó todo el idealismo alemán, de Fichte y Schelling hasta Hegel, que partieron de sus problemas para superarlos en direcciones muy distintas. También la ética contemporánea sigue discutiendo el formalismo kantiano, y buena parte de la filosofía política del siglo veinte, empezando por la obra de John Rawls, retoma la idea de una razón práctica capaz de fundar principios válidos para cualquiera.",
  "En la Crítica del Juicio Kant analiza lo bello y lo sublime como juicios reflexionantes que reclaman validez universal sin apoyarse en concepto alguno. El placer estético no proviene del interés por la existencia del objeto, sino del libre juego entre la imaginación y el entendimiento. Lo sublime, en cambio, nace del desajuste entre nuestra capacidad de representar y aquello que la desborda, y termina remitiéndonos a nuestra propia vocación moral.",
];

const lfBody = PARAGRAPHS.join("\n\n");
const crlfBody = lfBody.replace(/\n/g, "\r\n");

describe("chunkMarkdown", () => {
  it("splits a document into passages on blank lines", () => {
    expect(chunkMarkdown(lfBody).length).toBeGreaterThan(1);
  });

  // Regression: every topic file on disk is CRLF. Splitting on /\n{2,}/ alone
  // never matches "\r\n\r\n", which collapsed each document into one passage —
  // retrieval then returned the whole body and silently did nothing.
  it("splits CRLF documents the same way as LF ones", () => {
    const lf = chunkMarkdown(lfBody);
    const crlf = chunkMarkdown(crlfBody);
    expect(crlf.length).toBe(lf.length);
    expect(crlf.length).toBeGreaterThan(1);
    expect(crlf.map((c) => c.text)).toEqual(lf.map((c) => c.text));
  });

  it("handles lone-CR line endings too", () => {
    const crBody = lfBody.replace(/\n/g, "\r");
    expect(chunkMarkdown(crBody).length).toBe(chunkMarkdown(lfBody).length);
  });

  it("numbers passages in reading order", () => {
    expect(chunkMarkdown(lfBody).map((c) => c.index)).toEqual(
      chunkMarkdown(lfBody).map((_, i) => i)
    );
  });

  it("returns nothing for an empty body", () => {
    expect(chunkMarkdown("")).toEqual([]);
    expect(chunkMarkdown("\r\n\r\n   \r\n")).toEqual([]);
  });

  it("keeps a short document in a single passage", () => {
    expect(chunkMarkdown("Una sola idea breve.")).toHaveLength(1);
  });
});

describe("tokenize", () => {
  it("lowercases, strips accents and drops stopwords", () => {
    expect(tokenize("La Crítica de la razón PURA")).toEqual(["critica", "razon", "pura"]);
  });

  it("drops one-character noise", () => {
    expect(tokenize("a e i o u xy")).toEqual(["xy"]);
  });
});

describe("retrieve", () => {
  it("ranks the passage that answers the question first", () => {
    const [top] = retrieve(crlfBody, "¿Qué dice el imperativo categórico?", 1);
    expect(top.text).toContain("imperativo categórico");
  });

  it("actually trims a document instead of returning everything", () => {
    const context = retrieveContext(crlfBody, "¿Qué es el imperativo categórico?", 2);
    expect(context.length).toBeLessThan(crlfBody.length);
    expect(context).toContain("imperativo categórico");
  });

  it("returns passages in reading order, not by score", () => {
    const picked = retrieve(crlfBody, "Kant Königsberg estética sublime", 3);
    const indices = picked.map((c) => c.index);
    expect(indices).toEqual([...indices].sort((a, b) => a - b));
  });

  it("returns every passage when the document has k or fewer", () => {
    const small = PARAGRAPHS.slice(0, 2).join("\r\n\r\n");
    expect(retrieve(small, "cualquier cosa", 4)).toHaveLength(2);
  });

  it("degrades to the opening passages when the query has no usable terms", () => {
    const picked = retrieve(crlfBody, "y de la", 2);
    expect(picked).toHaveLength(2);
    expect(picked[0].index).toBe(0);
  });
});
