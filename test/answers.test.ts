// What an agent's answers carry when a library, a document or its threads
// grow large: writes answer what they did, lists page, and a page too large
// to send is cut with a note.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect, it } from "@effect/vitest";
import { QUARK_LIMITS } from "@matter/sdk";
import { runQuark } from "@matter/testing";
import * as Effect from "effect/Effect";
import { textFile } from "../src/model.js";
import { pdfService, toolsService } from "../src/service.js";
import { makePdf } from "./fixtures.js";
import { at, manyComments, manyDocuments, poster, textBytes } from "./large.js";
import { storedJson } from "./stored.js";

const folder = new URL("..", import.meta.url).pathname;
const json = (value: unknown) => new TextEncoder().encode(storedJson(value));
const withLibrary = (library: unknown) =>
  runQuark({ folder, data: { "library.json": json(library) } });
/** An answer as the agent reads it: its first text part, parsed. */
const parsed = (answer: unknown) =>
  JSON.parse((answer as { content: { text: string }[] }).content[0]?.text ?? "null");

it.effect("an agent's reply answers its id and the thread's state, not the thread again", () =>
  Effect.gen(function* () {
    const q = yield* runQuark({ folder });
    const file = join(q.dataDir, "r.pdf");
    yield* Effect.promise(async () => writeFile(file, await makePdf([["One"], ["Two"]])));
    const { document } = yield* q.agent.call(toolsService.open, { path: file });
    const thread = yield* q.agent.call(toolsService.comment, {
      document: document.id,
      page: 2,
      body: "Is this the right figure?",
    });
    let last: unknown;
    for (let n = 0; n < 50; n++) {
      last = yield* q.agent.mcp("matter_pdf_reply", {
        comment: thread.id,
        body: `${n} ${"y".repeat(995)}`,
      });
      expect(textBytes(last as never)).toBeLessThan(200);
    }
    const kept = (yield* q.read(pdfService.state)).comments[0];
    expect(parsed(last)).toEqual({
      comment: thread.id,
      reply: kept?.replies.at(-1)?.id,
      status: "open",
      replies: 50,
    });
    expect(yield* q.agent.call(toolsService.reply, { comment: thread.id, resolve: true })).toEqual({
      comment: thread.id,
      status: "resolved",
      replies: 50,
    });
  }),
);

it.effect("an agent's comment answers where it landed, not what it says", () =>
  Effect.gen(function* () {
    const q = yield* runQuark({ folder });
    const file = join(q.dataDir, "c.pdf");
    yield* Effect.promise(async () => writeFile(file, await makePdf([["One"], ["Two"]])));
    const { document } = yield* q.agent.call(toolsService.open, { path: file });
    const made = yield* q.agent.call(toolsService.comment, {
      document: document.id,
      quote: "Two",
      body: "Is this the right figure for the winter term, or the summer one?",
    });
    expect(made).toEqual({ id: expect.any(String), version: 1, page: 2, on: "text" });
  }),
);

it.effect("a publish names the threads it passed over by id, not with a sentence each", () =>
  Effect.gen(function* () {
    const q = yield* runQuark({ folder });
    const file = join(q.dataDir, "p.pdf");
    yield* Effect.promise(async () => writeFile(file, await makePdf([["One"], ["Two"]])));
    const { document } = yield* q.agent.call(toolsService.open, { path: file });
    const thread = yield* q.agent.call(toolsService.comment, { document: document.id, body: "?" });
    yield* Effect.promise(async () => writeFile(file, await makePdf([["One"], ["Two changed"]])));
    const gone = Array.from({ length: 50 }, (_, n) => `gone${n}`);
    const answer = yield* q.agent.mcp("matter_pdf_publish", {
      document: document.id,
      note: "Fixed the figure.",
      replies: [{ comment: thread.id, body: "Fixed." }, ...gone.map((comment) => ({ comment }))],
    });
    expect(parsed(answer)).toMatchObject({ resolved: [thread.id], skipped: gone });
    expect(textBytes(answer as never)).toBeLessThan(1_500);
  }),
);

it.effect("a large library lists newest first in pages, each going on from the last", () =>
  Effect.gen(function* () {
    const q = yield* withLibrary(manyDocuments(500));
    const first = yield* q.agent.mcp("matter_pdf_documents", {});
    // Within one answer, wherever the test's library sits: each document's
    // path is in its summary, so the bytes follow the temp folder's own length.
    expect(textBytes(first as never)).toBeLessThanOrEqual(QUARK_LIMITS.agentResultBytes);
    const page = parsed(first);
    expect(page.documents[0].id).toBe("d0500");
    expect(page).toMatchObject({ continueFrom: expect.any(String), more: expect.any(Number) });
    const seen: string[] = page.documents.map((each: { id: string }) => each.id);
    let from: string | undefined = page.continueFrom;
    while (from) {
      const next = yield* q.agent.call(toolsService.documents, { from });
      expect(next.documents[0]?.id).toBe(from);
      expect(next.more ?? 0).toBe(500 - seen.length - next.documents.length);
      seen.push(...next.documents.map((each) => each.id));
      from = next.continueFrom;
    }
    expect(seen).toEqual(manyDocuments(500).documents.map((each) => each.id));
  }),
);

it.effect("a common library is one answer, with nothing to go on from", () =>
  Effect.gen(function* () {
    const q = yield* withLibrary(manyDocuments(40));
    const listed = yield* q.agent.call(toolsService.documents, {});
    expect(listed.documents).toHaveLength(40);
    expect(listed).not.toHaveProperty("continueFrom");
    expect(listed).not.toHaveProperty("more");
  }),
);

it.effect(
  "a document's 500 threads come in pages, and its hand-off is picked up at the first",
  () =>
    Effect.gen(function* () {
      const q = yield* withLibrary(manyComments(500));
      const first = yield* q.agent.mcp("matter_pdf_feedback", {
        document: "d0001",
        pictures: "none",
      });
      expect(textBytes(first as never)).toBeLessThan(QUARK_LIMITS.agentResultBytes / 2);
      const page = parsed(first);
      expect(page.threads[0].id).toBe("c0001");
      expect(page.next).toEqual(expect.any(String));
      const picked = (yield* q.read(pdfService.state)).documents[0];
      expect(picked?.handoff).toMatchObject({
        pickedUp: expect.any(String),
        picker: { kind: "outside", name: "@matter/testing" },
      });
      const seen: { id: string; new?: true }[] = page.threads;
      let from: string | undefined = page.continueFrom;
      while (from) {
        const next = yield* q.agent.call(toolsService.feedback, {
          document: "d0001",
          pictures: "none",
          from,
        });
        expect(next.threads[0]?.id).toBe(from);
        expect(next.more ?? 0).toBe(500 - seen.length - next.threads.length);
        seen.push(...next.threads);
        from = next.continueFrom;
      }
      expect(seen.map((thread) => thread.id)).toEqual(
        manyComments(500).comments.map((comment) => comment.id),
      );
      // Reading on picked nothing up again, and every thread was new to it.
      expect((yield* q.read(pdfService.state)).documents[0]).toEqual(picked);
      expect(seen.every((thread) => thread.new)).toBe(true);
    }),
);

it.effect("reading on flags as new what was made since the pick-up before the first page", () =>
  Effect.gen(function* () {
    const library = manyComments(120);
    // An agent took feedback once, as the 98th comment was made.
    const [document] = library.documents;
    const q = yield* withLibrary({
      ...library,
      documents: [{ ...document, lastPickup: at(100) }],
    });
    const first = yield* q.agent.call(toolsService.feedback, {
      document: "d0001",
      pictures: "none",
    });
    const second = yield* q.agent.call(toolsService.feedback, {
      document: "d0001",
      pictures: "none",
      from: first.continueFrom ?? "",
    });
    const fresh = [...first.threads, ...second.threads]
      .filter((thread) => thread.new)
      .map((thread) => thread.id);
    expect(fresh[0]).toBe("c0099");
    expect(first.threads.some((thread) => thread.new)).toBe(false);
  }),
);

it.effect("a page too large to send answers as much of its text as fits, cut at a line", () =>
  Effect.gen(function* () {
    const q = yield* runQuark({ folder });
    const file = join(q.dataDir, "poster.pdf");
    yield* Effect.promise(async () => writeFile(file, await poster(150_000)));
    yield* q.agent.call(toolsService.open, { path: file });
    const answer = yield* q.agent.mcp("matter_pdf_read", { document: file, pages: "1" });
    expect(textBytes(answer as never)).toBeLessThanOrEqual(QUARK_LIMITS.agentResultBytes);
    const read = parsed(answer);
    expect(read).not.toHaveProperty("more");
    const [page] = read.pages;
    expect(page.page).toBe(1);
    expect(page.text.length).toBeGreaterThan(40_000);
    expect(page.cut).toMatch(/1\d\d,\d{3} characters/);
    expect(page.text.endsWith("\n")).toBe(false);
    expect(page.text.split("\n").every((line: string) => line.length > 400)).toBe(true);
  }),
);

it.effect("an outline and pages fit beside thousands of changed pages", () =>
  Effect.gen(function* () {
    const pages = 5000;
    const library = manyDocuments(1);
    const [document] = library.documents;
    const [version] = document?.versions ?? [];
    const changed = Array.from({ length: pages }, (_, index) => index + 1);
    const q = yield* withLibrary({
      ...library,
      documents: [{ ...document, versions: [{ ...version, pages, changed }] }],
    });
    // Its pages' text as kept beside its file, so no PDF is read.
    const kept = join(q.dataDir, textFile("d0001", 1));
    yield* Effect.promise(async () => {
      await mkdir(dirname(kept), { recursive: true });
      await writeFile(
        kept,
        JSON.stringify({
          format: 2,
          pages: changed.map((n) => ({
            // The last is a poster, too large for an answer.
            text: `第${n}章 ${"図書館の利用と記録について".repeat(8)}${n === pages ? "\nposter".repeat(20_000) : ""}`,
            width: 600,
            height: 800,
          })),
        }),
      );
    });
    const answer = yield* q.agent.mcp("matter_pdf_read", { document: "d0001" });
    expect(textBytes(answer as never)).toBeLessThanOrEqual(QUARK_LIMITS.agentResultBytes);
    const read = parsed(answer);
    expect(read.outline).toMatch(/^1: 第1章/);
    expect(read.next).toMatch(/only one page in \d+ is listed.*: give pages/);
    const some = yield* q.agent.mcp("matter_pdf_read", { document: "d0001", pages: "1-4999" });
    expect(textBytes(some as never)).toBeLessThanOrEqual(QUARK_LIMITS.agentResultBytes);
    const { pages: first, more } = parsed(some);
    expect(first.length).toBeGreaterThan(50);
    expect(more).toContain(`before page ${first.length + 1};`);
    // A page too large alone is cut to what the changed pages leave.
    const poster = yield* q.agent.mcp("matter_pdf_read", { document: "d0001", pages: "5000" });
    expect(textBytes(poster as never)).toBeLessThanOrEqual(QUARK_LIMITS.agentResultBytes);
    expect(parsed(poster).pages[0].cut).toMatch(/^Cut at a line's end to its first /);
  }),
);
