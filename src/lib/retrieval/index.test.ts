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

  // A heading packed onto the end of the previous passage was retrieved on its
  // own ("### Fenómeno y cosa en sí") while the paragraph it introduces sat in
  // the next passage, out of reach of the question that named it.
  it("never separates a heading from the text that follows it", () => {
    const body = [PARAGRAPHS[0], "### El imperativo categórico", PARAGRAPHS[1], "## La crítica", PARAGRAPHS[2]].join("\n\n");
    const chunks = chunkMarkdown(body).map((c) => c.text);
    for (const [heading, next] of [
      ["### El imperativo categórico", PARAGRAPHS[1]],
      ["## La crítica", PARAGRAPHS[2]],
    ]) {
      const chunk = chunks.find((c) => c.includes(heading));
      expect(chunk, heading).toBeDefined();
      expect(chunk!.endsWith(heading), `${heading} should not end its passage`).toBe(false);
      expect(chunk).toContain(next.slice(0, 60));
    }
  });

  it("keeps short sections after a heading in the same passage", () => {
    const body = ["## Breve", "Una idea corta.", "Otra idea corta."].join("\n\n");
    expect(chunkMarkdown(body)).toHaveLength(1);
  });
});

// A topic's provenance notes name the very works a learner asks about, so they
// outranked the passage that answered "¿Cuáles son las reglas del método?" and
// handed the tutor a list of editions instead. They stay on the page, not in
// what the tutor is given.
describe("sources sections", () => {
  const SOURCES =
    "## Fuentes de este tema\n\n" +
    "- Kant, *Crítica de la razón práctica* y *Fundamentación de la metafísica de las costumbres*, donde formula el imperativo categórico, en la traducción de Manuel García Morente, de dominio público, transcrita en `raw/kant.md`. Las citas del imperativo categórico y de la ley universal son traducción propia del alemán.\n" +
    "- Las referencias a Fichte, Schelling y Hegel proceden del conocimiento general de sus obras.";
  const AFTER =
    "## Véase también\n\nLa relación entre el imperativo categórico y la ética de la virtud de Aristóteles, y la discusión posterior sobre el formalismo, se trata en los temas de ética, donde se compara su ley universal con el cálculo de consecuencias del utilitarismo.";

  it("leaves a sources section out of the passages", () => {
    const chunks = chunkMarkdown(`${lfBody}\n\n${SOURCES}`);
    expect(chunks.map((c) => c.text).join("\n")).not.toMatch(/Fuentes de este tema|García Morente/);
    expect(chunks.length).toBe(chunkMarkdown(lfBody).length);
  });

  it("does the same for an English sources heading and CRLF files", () => {
    const english = SOURCES.replace("## Fuentes de este tema", "## Sources").replace(/\n/g, "\r\n");
    const chunks = chunkMarkdown(`${crlfBody}\r\n\r\n${english}`);
    expect(chunks.map((c) => c.text).join("\n")).not.toMatch(/García Morente/);
  });

  it("keeps the sections that follow it", () => {
    const text = chunkMarkdown(`${lfBody}\n\n${SOURCES}\n\n${AFTER}`)
      .map((c) => c.text)
      .join("\n");
    expect(text).toContain("Véase también");
    expect(text).not.toContain("García Morente");
  });

  it("is never what retrieval returns for a question about the work it cites", () => {
    const context = retrieveContext(`${lfBody}\n\n${SOURCES}`, "¿Qué es el imperativo categórico?", 2);
    expect(context).not.toContain("García Morente");
    expect(context).toContain("ley universal");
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
  // An introduction names the concept and the passage after it develops it
  // without repeating the words of the question. Lexical scoring gives that
  // passage ~0, so it lost its slot to unrelated filler.
  it("prefers the passage after a strong match over near-irrelevant filler", () => {
    const intro =
      "### El imperativo categórico\n\nLas órdenes de la razón se llaman imperativos. Kant formula el imperativo categórico de varias maneras, que distingue con cuidado de los imperativos hipotéticos, válidos solo como medio para un fin que alguien desea alcanzar.";
    const formulas =
      "> Obra solo según aquella máxima por la cual puedas querer al mismo tiempo que se convierta en ley universal.\n\n> Obra de tal modo que trates a la humanidad, tanto en tu persona como en la de cualquier otro, siempre como un fin y nunca solamente como un medio. Su ejemplo es la falsa promesa de quien pide dinero prestado sin intención de devolverlo.";
    const body = [PARAGRAPHS[0], PARAGRAPHS[3], intro, formulas, PARAGRAPHS[4], PARAGRAPHS[2]].join("\n\n");
    const context = retrieveContext(body, "¿En qué consiste el imperativo categórico?", 2);
    expect(context).toContain("ley universal");
  });

  it("still fills every slot when nothing scores", () => {
    expect(retrieve(lfBody, "xyzzy plugh", 3)).toHaveLength(3);
  });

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
