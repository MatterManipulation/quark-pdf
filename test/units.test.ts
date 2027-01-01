// @vitest-environment jsdom
import { expect, test } from "vitest";
import { changedPages } from "../src/diff.js";
import {
  cutThread,
  documentsListed,
  feedbackOf,
  handOffMessage,
  summaryOf,
} from "../src/feedback.js";
import { findIn } from "../src/finding.js";
import type { Comment, PdfDocument } from "../src/model.js";
import { outlineOf } from "../src/outline.js";
import { jsonBytes } from "../src/paging.js";
import { findQuote, mergeLines, type TextRun, textIn } from "../src/quotes.js";
import { pagesIn } from "../src/ranges.js";
import { repairText } from "../src/text.js";
import { gutterFor, SIDEBAR_LEAST, SIDEBAR_MOST, sidebarWidth } from "../ui/layout.js";
import { quoteOf } from "../ui/marks.js";
import { views } from "../ui/views.js";
import { manyComments } from "./large.js";

test("a narrow window gives its pages more of its width, and a wide one keeps the full sidebar", () => {
  // Half of a laptop's screen, beside a conversation.
  expect(sidebarWidth(590)).toBeLessThan(SIDEBAR_MOST);
  expect(590 - sidebarWidth(590)).toBeGreaterThanOrEqual(360);
  expect(sidebarWidth(1180)).toBe(SIDEBAR_MOST);
  expect(sidebarWidth(320)).toBe(SIDEBAR_LEAST);
  // Growing the window never shrinks the sidebar.
  for (let width = 300; width < 1400; width += 10)
    expect(sidebarWidth(width + 10)).toBeGreaterThanOrEqual(sidebarWidth(width));
  expect(gutterFor(360)).toBeLessThan(gutterFor(900));
});

test("a changed page is marked alone, and an inserted one doesn't mark every page after it", () => {
  expect(changedPages(["a", "b", "c"], ["a", "b", "c"])).toEqual([]);
  expect(changedPages(["a", "b", "c"], ["a", "B", "c"])).toEqual([2]);
  expect(changedPages(["a", "b", "c"], ["a", "new", "b", "c"])).toEqual([2]);
  expect(changedPages(["a", "b", "c"], ["a", "c"])).toEqual([]);
  expect(changedPages([], ["a", "b"])).toEqual([1, 2]);
  // Spacing alone is no change.
  expect(changedPages(["one  two\nthree"], ["one two three"])).toEqual([]);
});

const run = (str: string, x: number, y: number, w: number): TextRun => ({
  str,
  box: { x, y, w, h: 0.02 },
});

test("a quote is found across runs and spaces, as one box per line", () => {
  const runs = [
    run("The quick ", 0.1, 0.1, 0.2),
    run("brown fox", 0.3, 0.1, 0.2),
    run("jumps over", 0.1, 0.14, 0.2),
  ];
  const match = findQuote(runs, "quick brown");
  expect(match?.occurrences).toBe(1);
  expect(match?.boxes).toHaveLength(1);
  // From partway into the first run to partway into the second.
  const [box] = match?.boxes ?? [];
  expect(box?.x).toBeGreaterThan(0.12);
  expect(box?.x).toBeLessThan(0.2);
  expect((box?.x ?? 0) + (box?.w ?? 0)).toBeGreaterThan(0.38);
  expect((box?.x ?? 0) + (box?.w ?? 0)).toBeLessThan(0.48);
  // Over two lines, two boxes; case and curly quotes don't matter.
  expect(findQuote(runs, "FOX JUMPS")?.boxes).toHaveLength(2);
  expect(findQuote([run("it’s here", 0, 0, 0.5)], "it's here")).toBeDefined();
  // An accent the page places apart is matched as it is there.
  const apart = "re\u0301sume\u0301";
  expect(findQuote([run(apart, 0, 0, 0.5)], apart)).toBeDefined();
  expect(findQuote(runs, "lazy dog")).toBeUndefined();
});

test("the occurrence picks which of several", () => {
  const runs = [run("one fish two fish", 0, 0.1, 0.8)];
  expect(findQuote(runs, "fish")?.occurrences).toBe(2);
  expect(findQuote(runs, "fish", 2)?.boxes[0]?.x).toBeGreaterThan(0.5);
  expect(findQuote(runs, "fish", 3)).toBeUndefined();
});

test("boxes side by side on a line merge; lines apart stay apart", () => {
  const merged = mergeLines([
    { x: 0.1, y: 0.1, w: 0.1, h: 0.02 },
    { x: 0.205, y: 0.101, w: 0.1, h: 0.02 },
    { x: 0.1, y: 0.2, w: 0.1, h: 0.02 },
  ]);
  expect(merged).toHaveLength(2);
  expect(merged[0]?.w).toBeCloseTo(0.205);
});

test("a range of pages", () => {
  expect(pagesIn("2-4, 7", 10)).toEqual([2, 3, 4, 7]);
  expect(pagesIn("4-2", 10)).toEqual([2, 3, 4]);
  expect(pagesIn("9-20", 10)).toEqual([9, 10]);
  expect(pagesIn("11", 10)).toBeUndefined();
  expect(pagesIn("two", 10)).toBeUndefined();
});

/** What a find of `words` shows of a one-page text, if it has them. */
const passage = (text: string, words: string) => findIn([text], [1], words).found[0]?.passage;

test("words are found in any order, as a PDF may break them", () => {
  const page = `${"Before. ".repeat(40)}Staff wore coats when the boi-\nler at Harrow Street failed.${" After.".repeat(40)}`;
  expect(passage(page, "“Harrow street” BOILER")).toMatch(
    /^….* Staff wore coats when the boi- ler at Harrow Street failed\. .*…$/,
  );
  expect(passage(page, "Harrow fire")).toBeUndefined();
  expect(passage("The committee’s well-\nknown (1,312) readers", "committee's wellknown")).toBe(
    "…The committee’s well- known (1,312) readers…",
  );
  expect(passage("第3章 図書館\n委員会", "図書館委員会")).toBeDefined();
  expect(passage("第 3 章", "第3章")).toBeDefined();
  expect(passage("ห้องสมุด ประชาชน", "ห้องสมุดประชาชน")).toBeDefined();
  expect(passage("독서 모임은 도서\n관에서 열린다", "도서관에서")).toBeDefined();
  expect(passage("\ufedb\ufe98\ufe8e\ufe8f", "كتاب")).toBe("…كتاب…");
  expect(passage("un cafe\u0301", "café")).toBeDefined();
  expect(passage("Any text", "—")).toBeUndefined();
  expect(passage("qui eſt util-\niſée", "UTILISÉE")).toBe("…qui eſt util- iſée…");
});

test("a word isn't found across its neighbours, nor a number in another", () => {
  expect(passage("the resulting file", "there")).toBeUndefined();
  expect(passage("the\nresulting file", "there")).toBeUndefined();
  expect(passage("the printer is known", "risk")).toBeUndefined();
  expect(passage("도서 관리", "도서관")).toBeUndefined();
  expect(passage("Contents 1 2", "12")).toBeUndefined();
  expect(passage("Page 17 of 20", "page 7")).toBeUndefined();
  expect(passage("pages 20–21", "2021")).toBeUndefined();
  expect(passage("pages 20–21", "20-21")).toBeDefined();
  expect(passage("in 2021", "20-21")).toBeUndefined();
  expect(passage("room 12", "1-2")).toBeUndefined();
});

test("a find shows where most of its words are, whole ones before parts of others", () => {
  const far = "x ".repeat(200);
  expect(passage(`The start. ${far}Modern art sells.`, "art")).toMatch(/ Modern art sells\.…$/);
  expect(passage(`The start. ${far}`, "art")).toMatch(/^…The start\. /);
  expect(passage(`Harrow ${far}the boiler at Harrow`, "harrow boiler")).toMatch(
    / the boiler at Harrow…$/,
  );
  // One longer than the passage is shown whole.
  const long = `${"ab-".repeat(60)}ab`;
  expect(passage(`${far}${long}`, long)).toContain(`x ${long}`);
  // Neither edge falls inside a character of two code units.
  for (const pad of ["", "x"])
    expect(passage(`${"📚".repeat(90)}${pad}boiler${pad}${"📚".repeat(90)}`, "boiler")).not.toMatch(
      /\p{Surrogate}/u,
    );
});

test("a find names the pages it shows no passage of, and says which have no text", () => {
  const texts = Array.from({ length: 40 }, (_, n) => (n === 2 ? " " : "図書館 委員会"));
  const all = texts.map((_, n) => n + 1);
  const { found, more, searched } = findIn(texts, [2, 3, ...all.slice(3, 39)], "図書館");
  expect(found).toHaveLength(30);
  expect(more).toContain("7 more pages have them: 33-39.");
  expect(searched).toBe("38 pages, 1 with no text to find: matter_pdf_look shows them.");
  // More than a range can name: where to go on from.
  const odd = Array.from({ length: 400 }, (_, n) => (n % 2 ? "x" : "図書館"));
  const many = findIn(odd, [...odd.keys()].slice(1), "図書館");
  expect(many.more).toBe(
    '170 more pages have them: go on with `pages` "61-399", or give more words.',
  );
  expect(findIn(["Any text"], [1], "“—”")).toEqual({
    found: [],
    searched: "Nothing: `find` has only marks, and no word to find.",
  });
});

test("no find is slow on a page made to be: it grows with the page alone", () => {
  const hostile: [page: string, find: string][] = [
    ["관\n\n".repeat(3000), "관".repeat(148)],
    ["A-C-D-".repeat(1500), `${"A-C-D-".repeat(12)}x`],
    ["-".repeat(10_000), `“${"-".repeat(60)}x`],
    ["- ".repeat(5000), "a-'".repeat(66)],
    ["図 ".repeat(5000), `${"図".repeat(199)}x`],
    [
      `${"a ".repeat(5000)}${"bcdefghijklmnopqrstuvwxyz".split("").join(" ")}`,
      "a b c d e f g h i j k l",
    ],
  ];
  const started = performance.now();
  for (const [page, find] of hostile) passage(page, find);
  // Together they take some 30 ms; a pattern took minutes on the first.
  expect(performance.now() - started).toBeLessThan(2000);
});

test("text a PDF's map got wrong reads right", () => {
  expect(repairText("estimated at \u008096,000")).toBe("estimated at €96,000");
  expect(repairText("the \uf001rst week")).toBe("the first week");
  expect(repairText("the ﬁrst ﬂoor")).toBe("the first floor");
  expect(findQuote([run("cost \u008096,000", 0, 0, 0.5)], "€96,000")).toBeDefined();
});

test("an area gives the text inside it, a line at a time", () => {
  const runs = [
    run("Quarterly ", 0.1, 0.1, 0.15),
    run("report", 0.25, 0.1, 0.1),
    run("Revenue", 0.1, 0.14, 0.1),
    // Placed apart with no space between: still two words.
    run("grew", 0.205, 0.14, 0.06),
    // Mostly outside the area: left out.
    run("Half in", 0.5, 0.14, 0.4),
    run("Far below", 0.1, 0.5, 0.2),
  ];
  expect(textIn(runs, { x: 0.05, y: 0.05, w: 0.55, h: 0.15 })).toBe(
    "Quarterly report\nRevenue grew",
  );
  expect(textIn(runs, { x: 0.6, y: 0.6, w: 0.2, h: 0.2 })).toBe("");
});

const documentNamed = (title: string): PdfDocument => ({
  id: "d1",
  title,
  following: true,
  at: "2026-10-15T10:00:00.000Z",
  versions: [],
  seen: 0,
  handoff: { at: "2026-10-15T10:00:00.000Z" },
});
const openThread = (id: string): Comment => ({
  id,
  document: "d1",
  version: 1,
  anchor: { kind: "version" },
  body: "?",
  author: "person",
  at: "2026-10-15T10:00:00.000Z",
  status: "open",
  replies: [],
});

test("a hand-off's first line is the person's to read; the rest tells the agent which document and what ends it", () => {
  const told = handOffMessage(documentNamed("Q3 Report"), [openThread("a"), openThread("b")]);
  const [line, ...rest] = told.split("\n");
  expect(line).toBe("Q3 Report was handed over for revision: 2 open threads.");
  expect(rest.join("\n")).toContain('matter_pdf_feedback({document: "d1"})');
  expect(rest.join("\n")).toContain("matter_pdf_publish");
  expect(told.length).toBeLessThanOrEqual(1000);
});

/** An outline with room for every line. */
const wholeOutline = (texts: readonly string[]) => outlineOf(texts, 60_000).outline.split("\n");

test("an outline gives each page's first line, or says it has no text", () => {
  expect(
    wholeOutline(["  Quarterly report\nRevenue grew.", "", `Outlook ${"x".repeat(200)}`]),
  ).toEqual(["1: Quarterly report", "2: (no text)", `3: Outlook ${"x".repeat(72)}…`]);
});

test("an outline fits its bytes at any length and in any script, and says which pages it lists", () => {
  const room = 60_000;
  // Each heading its own, past where an outline cuts it.
  const headings = {
    Latin: (n: number) => `${"On the keeping of records ".repeat(4)}${n}`,
    CJK: (n: number) => `第${n}章 ${"図書館の利用と記録について".repeat(8)}`,
    quoted: (n: number) => `"${n}\\" ${'"\\'.repeat(60)}`,
    // Each two code units, so some cut falls inside one.
    emoji: (n: number) => `${n % 2 ? "x" : ""}${"📚".repeat(60)}`,
  };
  for (const [script, heading] of Object.entries(headings))
    for (const pages of [500, 2000, 5000, 20_000]) {
      const texts = Array.from({ length: pages }, (_, i) => `${heading(i)}\nBody ${"ab"[i % 2]}`);
      const { outline, every } = outlineOf(texts, room);
      const said = `${script}, ${pages} pages`;
      expect(jsonBytes(outline), said).toBeLessThanOrEqual(room);
      expect(outline, said).not.toMatch(/\p{Surrogate}/u);
      const listed = outline.split("\n").map((line) => Number(line.split(":")[0]));
      expect(listed, said).toEqual(
        Array.from({ length: Math.ceil(pages / every) }, (_, i) => i * every + 1),
      );
      if (pages === 500) expect(every, said).toBe(1);
    }
});

test("a document's summary keeps a long note short: the agent wrote it", () => {
  const document = {
    ...documentNamed("Q3 Report"),
    versions: [
      {
        n: 1,
        file: "v1.pdf",
        at: "",
        author: "agent" as const,
        note: "x".repeat(1000),
        pages: 1,
        bytes: 1,
        sha256: "s",
      },
    ],
  };
  const summary = summaryOf(
    { root: "/data", followsChecked: true as const, documents: [document], comments: [] },
    document,
  );
  expect(summary.latest?.note?.length).toBeLessThanOrEqual(201);
  expect(summary.latest?.note).toMatch(/…$/);
});

test("an outline skips the running header or footer a page's text starts with", () => {
  const footer = (n: number) => `${n} / 3The Report · Q3`;
  expect(
    wholeOutline(["Intro\nWhy", `${footer(2)}\nMethods\nHow`, `${footer(3)}\nResults`]),
  ).toEqual(["1: Intro", "2: Methods", "3: Results"]);
  // A page with nothing but lines found on most pages starts with its first.
  expect(wholeOutline(["Part 1\nSame", "Part 2\nSame", "Part 3\nSame"])).toEqual([
    "1: Part 1",
    "2: Part 2",
    "3: Part 3",
  ]);
});

test("a document's window goes back to the library from Matter's header", () => {
  expect(views.review).toMatchObject({ parent: "library" });
});

test("the documents an agent lists are the newest that fit, then go on from where they stopped", () => {
  const documents = Array.from({ length: 5 }, (_, n) => ({
    ...documentNamed(`Report ${n}`),
    id: `d${n}`,
  }));
  const library = { root: "/data", followsChecked: true as const, documents, comments: [] };
  const one = JSON.stringify(summaryOf(library, documents[0] as PdfDocument)).length;
  // Room for two and a half summaries, with the answer's envelope.
  const room = one * 2.5 + 60;
  const listed = documentsListed(library, { room });
  expect(listed?.documents.map((each) => each.id)).toEqual(["d0", "d1"]);
  expect(listed).toMatchObject({ continueFrom: "d2", more: 3 });
  expect(documentsListed(library, { room, from: "d2" })).toMatchObject({
    documents: [{ id: "d2" }, { id: "d3" }],
    continueFrom: "d4",
    more: 1,
  });
  expect(documentsListed(library, { room, from: "gone" })).toBeUndefined();
  expect(documentsListed(library, { room: one * 10 })).toEqual({
    documents: documents.map((each) => summaryOf(library, each)),
  });
});

test("the documents listed fit their room in UTF-8 bytes, answer and all", () => {
  const titled = (n: number): PdfDocument => ({
    ...documentNamed("報告書".repeat(66)),
    id: `d${n}`,
    versions: [
      {
        n: 1,
        file: "v1.pdf",
        at: "",
        author: "agent" as const,
        note: "改訂".repeat(100),
        pages: 1,
        bytes: 1,
        sha256: "s",
      },
    ],
  });
  const library = {
    root: "/data",
    followsChecked: true as const,
    documents: Array.from({ length: 90 }, (_, n) => titled(n)),
    comments: [],
  };
  const room = 20_000;
  const listed = documentsListed(library, { room });
  expect(new TextEncoder().encode(JSON.stringify(listed)).length).toBeLessThanOrEqual(room);
  expect(listed?.more).toBe(90 - (listed?.documents.length ?? 0));
  expect(listed?.documents.length).toBeGreaterThan(0);
});

test("a thread too large to send keeps its newest replies, then cuts the text under its area", () => {
  const room = 60_000;
  const reply = (n: number) => ({ by: "agent", body: `${n} ${"y".repeat(7_990)}`, at: "" });
  const thread = {
    id: "t1",
    version: 1,
    page: 1,
    on: "area" as const,
    text: "word ".repeat(30_000),
    body: "Too dense",
    by: "person",
    at: "",
    status: "open" as const,
    replies: Array.from({ length: 20 }, (_, n) => reply(n)),
  };
  const fits = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length < room;
  const fewer = cutThread({ ...thread, text: "Revenue" }, room);
  expect(fits(fewer)).toBe(true);
  expect(fewer.replies.at(-1)).toEqual(reply(19));
  expect(fewer.cut).toBe(
    `Too large to send whole: its first ${20 - fewer.replies.length} of 20 replies are left out.`,
  );
  const bare = cutThread(thread, room);
  expect(fits(bare)).toBe(true);
  expect(bare.replies).toEqual([]);
  expect(bare.text?.length).toBeGreaterThan(40_000);
  expect(bare.cut).toBe(
    `Too large to send whole: its 20 replies are left out, and the text under its area is cut to ${bare.text?.length.toLocaleString("en")} of 150,000 characters.`,
  );
});

test("feedback goes on from a thread of the document's, and from no other", () => {
  const library = manyComments(3);
  const [document] = library.documents;
  if (!document) throw new Error("No document");
  const page = (from?: string) =>
    feedbackOf(library, document, {
      include: "open",
      ...(from ? { from } : {}),
      since: undefined,
      room: 60_000,
    });
  expect(page("c0002")?.threads.map((thread) => thread.id)).toEqual(["c0002", "c0003"]);
  expect(page("elsewhere")).toBeUndefined();
});

test("a quote across a line end keeps the words either side apart", () => {
  // pdf.js's text layer: a span per run, a <br> where its line ends.
  const layer = document.createElement("div");
  layer.innerHTML =
    '<span>the north field are</span><br role="presentation"><span>let. Members agreed</span>';
  document.body.append(layer);
  const range = document.createRange();
  range.setStart(layer.firstChild?.firstChild as Node, 10);
  range.setEnd(layer.lastChild?.firstChild as Node, 4);
  expect(quoteOf(range)).toBe("field are let.");
  layer.remove();
});
