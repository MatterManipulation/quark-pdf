import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { PermissionOff } from "@matter/sdk";
import { runQuark, startQuark } from "@matter/testing";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import Quark from "../src/index.js";
import { pdfService, toolsService } from "../src/service.js";
import { DOT_PNG, makePdf, notifying, protectedPdf, withoutPalette } from "./fixtures.js";
import { storedJson } from "./stored.js";

const run = () => runQuark({ folder: new URL("..", import.meta.url).pathname });
const fileAt = Effect.fn(function* (root: string, lines: readonly (readonly string[])[]) {
  const file = join(root, "input.pdf");
  yield* Effect.promise(async () => writeFile(file, await makePdf(lines, "Report")));
  return file;
});
it.effect(
  "opens the same file once, reads pages, and preserves versions and snapshots through restart",
  () =>
    Effect.gen(function* () {
      const q = yield* run();
      const file = yield* fileAt(q.dataDir, [["First page"], ["Second page"]]);
      const opened = yield* q.agent.call(toolsService.open, { path: file });
      const id = opened.document.id;
      expect((yield* q.agent.call(toolsService.open, { path: file })).created).toBe(false);
      expect((yield* q.agent.call(toolsService.read, { document: id, pages: "2" })).pages).toEqual([
        { page: 2, text: expect.stringContaining("Second page") },
      ]);
      const c = yield* q.call(pdfService.comment, {
        document: id,
        version: 1,
        anchor: { kind: "page", page: 1 },
        body: "Revise",
        snapshot: DOT_PNG,
      });
      const before = yield* q.read(pdfService.state);
      yield* q.restart;
      expect(yield* q.read(pdfService.state)).toEqual(before);
      expect(
        yield* Effect.promise(() => readFile(join(q.dataDir, `snapshots/${c.id}.png`), "base64")),
      ).toBe(DOT_PNG);
      expect(
        JSON.parse(
          yield* Effect.promise(() =>
            readFile(join(q.dataDir, `documents/${id}/v1.text.json`), "utf8"),
          ),
        ).format,
      ).toBe(2);
    }),
);
it.effect(
  "publishing a version answers its threads, and the same file again is no new version",
  () =>
    Effect.gen(function* () {
      const q = yield* run();
      const file = yield* fileAt(q.dataDir, [["Original"]]);
      const { id } = yield* q.call(pdfService.addFile, { path: file });
      const c = yield* q.call(pdfService.comment, {
        document: id,
        version: 1,
        anchor: { kind: "version" },
        body: "Change it",
      });
      yield* q.call(pdfService.setFollowing, { document: id, following: false });
      yield* fileAt(q.dataDir, [["Revised"]]);
      const result = yield* q.agent.call(toolsService.publish, {
        document: id,
        path: file,
        note: "Updated",
        replies: [{ comment: c.id, body: "Done" }],
      });
      expect(result.version).toBe(2);
      const state = yield* q.read(pdfService.state);
      expect(state.comments[0]).toMatchObject({
        status: "resolved",
        resolvedIn: 2,
        replies: [{ body: "Done" }],
      });
      expect(state.documents[0]?.versions[1]?.note).toBe("Updated");
      const again = yield* q.agent
        .call(toolsService.publish, { document: id, path: file, note: "Again" })
        .pipe(Effect.flip);
      expect(again).toMatchObject({ code: "NO_CHANGES", version: 2 });
    }),
);
it.effect("feedback marks threads as read and omits previously seen snapshots", () =>
  Effect.gen(function* () {
    const q = yield* run();
    const file = yield* fileAt(q.dataDir, [["Hello"]]);
    const { id } = yield* q.call(pdfService.addFile, { path: file });
    const c = yield* q.call(pdfService.comment, {
      document: id,
      version: 1,
      anchor: { kind: "page", page: 1 },
      body: "Look",
      snapshot: DOT_PNG,
    });
    const result = yield* q.agent.call(toolsService.feedback, { document: id });
    expect(result.pictures).toEqual([c.id]);
    expect(result.threads[0]?.new).toBe(true);
    const second = yield* q.agent.mcp("matter_pdf_feedback", { document: id });
    expect(second.content.some((part) => part.type === "image")).toBe(false);
    const value = second.content[0];
    if (value?.type !== "text") return yield* Effect.die("Missing feedback");
    expect(JSON.parse(value.text).threads[0].new).toBeUndefined();
  }),
);
it.effect("returns an outline for long text and coded refusals for invalid pages", () =>
  Effect.gen(function* () {
    const q = yield* run();
    const file = yield* fileAt(
      q.dataDir,
      Array.from({ length: 20 }, (_, i) => [
        `Page ${i + 1}`,
        ...Array.from({ length: 25 }, () => "Many words on a line that fits the page."),
      ]),
    );
    const { id } = yield* q.call(pdfService.addFile, { path: file });
    const { outline } = yield* q.agent.call(toolsService.read, { document: id });
    expect(outline?.split("\n")).toHaveLength(20);
    const result = yield* q.agent
      .call(toolsService.read, { document: id, pages: "99" })
      .pipe(Effect.flip);
    expect(result.code).toBe("PAGES_NOT_FOUND");
  }),
);
it.effect("finds the pages that have every word, among those asked for", () =>
  Effect.gen(function* () {
    const q = yield* run();
    const file = yield* fileAt(
      q.dataDir,
      Array.from({ length: 20 }, (_, i) => [
        `Page ${i + 1}`,
        ...Array.from({ length: 25 }, () => "Many words on a line that fits the page."),
        ...(i % 5 === 1 ? ["Staff wore coats when the boiler at Harrow Street failed."] : []),
      ]),
    );
    const { id } = yield* q.call(pdfService.addFile, { path: file });
    const find = (words: string, pages?: string) =>
      q.agent.call(toolsService.read, {
        document: id,
        find: words,
        ...(pages ? { pages } : {}),
      });
    const all = yield* find("Harrow Street boiler");
    expect(all.found?.map(({ page }) => page)).toEqual([2, 7, 12, 17]);
    expect(all.found?.[0]?.passage).toContain("coats when the boiler at Harrow Street failed.");
    expect(all.searched).toBe("20 pages, each with text.");
    expect(all).not.toHaveProperty("outline");
    expect((yield* find("boiler", "3-12")).found?.map(({ page }) => page)).toEqual([7, 12]);
    expect((yield* find("furnace")).found).toEqual([]);
    expect((yield* find("boiler", "99").pipe(Effect.flip)).code).toBe("PAGES_NOT_FOUND");
  }),
);
it.effect("feedback answers its threads once, then each picture after its caption", () =>
  Effect.gen(function* () {
    const q = yield* run();
    const file = yield* fileAt(q.dataDir, [["Hello"]]);
    const { id } = yield* q.call(pdfService.addFile, { path: file });
    yield* q.call(pdfService.comment, {
      document: id,
      version: 1,
      anchor: { kind: "page", page: 1 },
      body: "Look",
      snapshot: DOT_PNG,
    });
    const result = yield* q.agent.mcp("matter_pdf_feedback", { document: id, pictures: "all" });
    // The feedback once, as itself, then the picture after the line naming its thread.
    const [answer, caption, picture, ...rest] = result.content;
    expect(answer?.type === "text" && JSON.parse(answer.text).threads).toHaveLength(1);
    expect(caption).toMatchObject({ type: "text", text: expect.stringContaining("marked") });
    expect(picture).toEqual({ type: "image", data: DOT_PNG, mimeType: "image/png" });
    expect(rest).toEqual([]);
    // The window's pictures are JPEGs; a PNG is one kept from before.
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString("base64");
    yield* q.call(pdfService.comment, {
      document: id,
      version: 1,
      anchor: { kind: "page", page: 1 },
      body: "And here",
      snapshot: jpeg,
    });
    const next = yield* q.agent.mcp("matter_pdf_feedback", { document: id });
    expect(next.content.filter((part) => part.type === "image")).toEqual([
      { type: "image", data: jpeg, mimeType: "image/jpeg" },
    ]);
  }),
);
it.effect("nine pictured comments: feedback sends eight pictures and names the ninth", () =>
  Effect.gen(function* () {
    const q = yield* run();
    const file = yield* fileAt(
      q.dataDir,
      Array.from({ length: 9 }, (_, page) => [`Page ${page + 1}`]),
    );
    const { id } = yield* q.call(pdfService.addFile, { path: file });
    const made: { id: string }[] = [];
    for (let page = 1; page <= 9; page += 1)
      made.push(
        yield* q.call(pdfService.comment, {
          document: id,
          version: 1,
          anchor: { kind: "page", page },
          body: `Fix page ${page}`,
          snapshot: DOT_PNG,
        }),
      );
    const result = yield* q.agent.mcp("matter_pdf_feedback", { document: id });
    const [answer, ...after] = result.content;
    expect(answer?.type === "text" && JSON.parse(answer.text).threads).toHaveLength(9);
    expect(after.filter((part) => part.type === "image")).toHaveLength(8);
    // The ninth, in reading order, is named for the agent to read from the version.
    expect(after.at(-1)).toMatchObject({
      type: "text",
      text: expect.stringContaining(`No room for the pictures of ${made[8]?.id}`),
    });
    // The next read sends the picture that didn't go, first.
    const next = yield* q.agent.mcp("matter_pdf_feedback", { document: id });
    const images = next.content.filter((part) => part.type === "image");
    expect(images).toHaveLength(1);
    expect(
      next.content.some(
        (part) => part.type === "text" && part.text.startsWith(`Thread ${made[8]?.id}`),
      ),
    ).toBe(true);
  }),
);

it.effect("unchanged publishing answers a thread without making a version", () =>
  Effect.gen(function* () {
    const q = yield* run();
    const file = yield* fileAt(q.dataDir, [["Final"]]);
    const { id } = yield* q.call(pdfService.addFile, { path: file });
    const c = yield* q.call(pdfService.comment, {
      document: id,
      version: 1,
      anchor: { kind: "version" },
      body: "Check",
    });
    const result = yield* q.agent.call(toolsService.publish, {
      document: id,
      note: "Checked",
      unchanged: true,
      replies: [{ comment: c.id, body: "All good" }],
    });
    expect(result.version).toBe(1);
    expect(result.unchanged).toBe(true);
    expect((yield* q.read(pdfService.state)).comments[0]?.status).toBe("resolved");
  }),
);
it.effect("a refused hand-off leaves the document with the person", () =>
  Effect.gen(function* () {
    // Matter's agent isn't there, as while Matter starts.
    const q = yield* runQuark({
      folder: new URL("..", import.meta.url).pathname,
      matterAgent: false,
    });
    const file = yield* fileAt(q.dataDir, [["Check"]]);
    const { id } = yield* q.call(pdfService.addFile, { path: file });
    const failure = yield* q
      .call(pdfService.handOff, { document: id, seen: null, to: "matter" })
      .pipe(Effect.flip);
    expect(failure.code).toBe("AGENT_UNAVAILABLE");
    expect((yield* q.read(pdfService.state)).documents[0]?.handoff).toBeUndefined();
  }),
);

it.effect("saved versions, comments and hand-backs target their document", () =>
  Effect.gen(function* () {
    const q = yield* startQuark(Quark, { provide: withoutPalette });
    const file = yield* fileAt(q.dataDir, [["Original"]]);
    const { id } = yield* q.call(pdfService.addFile, { path: file });
    yield* q.call(pdfService.setFollowing, { document: id, following: false });
    yield* q.agent.call(toolsService.comment, { document: id, body: "Question" });
    yield* q.agent.call(toolsService.publish, { document: id, note: "Checked", unchanged: true });
    yield* fileAt(q.dataDir, [["Revised"]]);
    yield* q.agent.call(toolsService.publish, { document: id, path: file, note: "Updated" });
    expect(q.notified).toHaveLength(3);
    expect(q.notified.map((n) => n.place)).toEqual([
      { view: "review", params: { id, version: 1 } },
      { view: "review", params: { id } },
      { view: "review", params: { id } },
    ]);
  }),
);
it.effect("the document index opens a document by ref after restart", () =>
  Effect.gen(function* () {
    const q = yield* run();
    const file = yield* fileAt(q.dataDir, [["Indexed"]]);
    const { document } = yield* q.agent.call(toolsService.open, {
      path: file,
      title: "Named report",
    });
    const id = document.id;
    yield* q.restart;
    expect(q.palette.entries).toMatchObject([{ id, title: "Named report" }]);
    expect(q.palette.entries[0]?.keywords).toEqual(["input.pdf"]);
    yield* q.palette.run(id);
    expect(q.opened.at(-1)).toEqual({ view: "review", props: { id } });
    yield* q.call(pdfService.remove, { document: id });
    yield* q.restart;
    expect(q.palette.entries).toEqual([]);
  }),
);

it.effect(
  "the palette follows saved changes, and offers Compare once there is a version before",
  () =>
    Effect.gen(function* () {
      const q = yield* run();
      expect(q.palette.entries).toEqual([]);
      const file = yield* fileAt(q.dataDir, [["Before"]]);
      const { id } = yield* q.call(pdfService.addFile, { path: file });
      yield* q.call(pdfService.setFollowing, { document: id, following: false });
      yield* fileAt(q.dataDir, [["After"]]);
      yield* q.agent.call(toolsService.publish, { document: id, path: file, note: "Revised" });
      yield* q.palette.run(id, "compare");
      expect(q.opened.at(-1)).toEqual({ view: "review", props: { id, compare: true } });
    }),
);

it.effect("a refused notification leaves the publish, the comment and the hand-back saved", () =>
  Effect.gen(function* () {
    const q = yield* startQuark(Quark, {
      provide: Layer.merge(
        withoutPalette,
        notifying(() => Effect.fail(new PermissionOff({ permission: "notifications" }))),
      ),
    });
    const file = yield* fileAt(q.dataDir, [["Original"]]);
    const { id } = yield* q.call(pdfService.addFile, { path: file });
    yield* q.call(pdfService.setFollowing, { document: id, following: false });
    yield* fileAt(q.dataDir, [["Revised"]]);
    const published = yield* q.agent.call(toolsService.publish, { document: id, note: "Revised" });
    const commented = yield* q.agent.call(toolsService.comment, { document: id, body: "Check" });
    const answered = yield* q.agent.call(toolsService.publish, {
      document: id,
      note: "Nothing else to change",
      unchanged: true,
      replies: [{ comment: commented.id, body: "Checked" }],
    });
    expect([published.version, answered.version]).toEqual([2, 2]);
    const saved = yield* q.read(pdfService.state);
    yield* q.restart;
    const restarted = yield* q.read(pdfService.state);
    expect(restarted).toEqual(saved);
    expect(restarted.documents[0]?.versions.map((each) => each.note)).toEqual([
      undefined,
      "Revised",
    ]);
    expect(restarted.comments[0]).toMatchObject({
      body: "Check",
      status: "resolved",
      replies: [{ body: "Checked" }],
    });
    expect(q.notified).toEqual([]);
  }),
);

it.effect("an agent comment notification opens the commented older version", () =>
  Effect.gen(function* () {
    const q = yield* startQuark(Quark, { provide: withoutPalette });
    const file = yield* fileAt(q.dataDir, [["Original"]]);
    const { id } = yield* q.call(pdfService.addFile, { path: file });
    yield* q.call(pdfService.setFollowing, { document: id, following: false });
    yield* fileAt(q.dataDir, [["Revised"]]);
    yield* q.agent.call(toolsService.publish, { document: id, path: file, note: "Updated" });
    yield* q.agent.call(toolsService.comment, {
      document: id,
      version: 1,
      body: "About the original",
    });
    expect(q.notified.at(-1)?.place).toEqual({ view: "review", params: { id, version: 1 } });
  }),
);

it.effect("a box on a page kept as having no text is saved without reading the PDF", () =>
  Effect.gen(function* () {
    const q = yield* run();
    const file = yield* fileAt(q.dataDir, [[], ["Said here"]]);
    const { id } = yield* q.call(pdfService.addFile, { path: file });
    const box = (page: number) =>
      q.call(pdfService.comment, {
        document: id,
        version: 1,
        anchor: { kind: "area", page, box: { x: 0, y: 0, w: 1, h: 1 } },
        body: "Move this",
      });
    expect((yield* box(2)).areaText).toBe("Said here");
    // Were it read again, the first page would say this.
    yield* Effect.promise(async () =>
      writeFile(
        join(q.dataDir, `documents/${id}/v1.pdf`),
        await makePdf([["Read again"], ["Said here"]]),
      ),
    );
    expect((yield* box(1)).areaText).toBeUndefined();
  }),
);
it.effect("an agent's comment on quoted text lands on the page that says it", () =>
  Effect.gen(function* () {
    const q = yield* run();
    const file = yield* fileAt(q.dataDir, [
      ["Revenue grew"],
      ["Next quarter looks good"],
      ["The committee\u2019s \u201creport\u201d \u2014 agreed unanimously."],
      ["Plain it's - dash text"],
      ["The years 1990\u20131995"],
      ["The years 1990-1995"],
    ]);
    const { id } = yield* q.call(pdfService.addFile, { path: file });
    const thread = yield* q.agent.call(toolsService.comment, {
      document: id,
      quote: "Next quarter looks good",
      body: "Should this say why?",
    });
    expect(thread).toMatchObject({ page: 2, on: "text" });
    const plain = yield* q.agent.call(toolsService.comment, {
      document: id,
      quote: 'committee\'s "report" - agreed',
      body: "Matches curly quotes and em-dash",
    });
    expect(plain).toMatchObject({ page: 3, on: "text" });
    const curly = yield* q.agent.call(toolsService.comment, {
      document: id,
      quote: "it\u2019s \u2014 dash",
      body: "Matches plain punctuation",
    });
    expect(curly).toMatchObject({ page: 4, on: "text" });
    const exact = yield* q.agent.call(toolsService.comment, {
      document: id,
      quote: "1990-1995",
      body: "As typed, though a page before has it with a long dash",
    });
    expect(exact).toMatchObject({ page: 6, on: "text" });
    const missing = yield* q.agent
      .call(toolsService.comment, { document: id, quote: "not on any page", body: "?" })
      .pipe(Effect.flip);
    expect(missing.code).toBe("QUOTE_NOT_FOUND");
  }),
);

it.effect("a version that isn't there tells the agent the versions there are", () =>
  Effect.gen(function* () {
    const q = yield* run();
    const file = yield* fileAt(q.dataDir, [["Only"]]);
    const { id } = yield* q.call(pdfService.addFile, { path: file });
    const result = yield* q.agent.mcp("matter_pdf_read", { document: id, version: 9 });
    const [answer] = result.content;
    expect(answer?.type === "text" && JSON.parse(answer.text)).toMatchObject({
      ok: false,
      code: "VERSION_NOT_FOUND",
      version: 9,
      versions: [1],
    });
  }),
);

it.effect("the tools an agent loads stay small", () =>
  Effect.gen(function* () {
    const q = yield* run();
    const listed = yield* q.tools;
    const size = listed.reduce(
      (sum, tool) =>
        sum +
        JSON.stringify({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema,
        }).length,
      0,
    );
    // About 1,900 tokens: what only some calls need belongs in the answers, where it comes up.
    expect(size).toBeLessThan(6800);
  }),
);

it.effect("each tool says how long the text it takes may be, and what it is for", () =>
  Effect.gen(function* () {
    const q = yield* run();
    const tools = yield* q.tools;
    const fields = (name: string) =>
      tools.find((tool) => tool.name === `matter_pdf_${name}`)?.inputSchema.properties;
    const body = { minLength: 1, maxLength: 8000 };
    expect(fields("open")).toMatchObject({
      title: {
        minLength: 1,
        maxLength: 200,
        description: "Its title; the PDF's own, or the file's name, otherwise.",
      },
      note: { maxLength: 4000, description: "What this version is, for the person." },
    });
    expect(fields("comment")).toMatchObject({ body });
    expect(fields("reply")).toMatchObject({ body });
    expect(fields("publish")).toMatchObject({
      note: {
        minLength: 1,
        maxLength: 4000,
        description: "What changed in this version, for the person.",
      },
      replies: { items: { properties: { body } } },
    });
  }),
);

it.effect("tools take no caller-supplied author name", () =>
  Effect.gen(function* () {
    const q = yield* run();
    for (const tool of yield* q.tools) {
      expect.soft(tool.inputSchema.properties, tool.name).not.toHaveProperty("agent");
      expect.soft(tool.inputSchema.properties, tool.name).not.toHaveProperty("name");
    }
    const file = yield* fileAt(q.dataDir, [["Original"]]);
    const { id } = yield* q.call(pdfService.addFile, { path: file });
    const thread = yield* q.call(pdfService.comment, {
      document: id,
      version: 1,
      anchor: { kind: "version" },
      body: "Question",
    });
    yield* q.call(pdfService.handOff, { document: id, seen: null, to: "matter" });
    const before = yield* q.read(pdfService.state);
    const attempts = [
      { tool: "open", input: { path: file } },
      { tool: "feedback", input: { document: id, pictures: "none" } },
      { tool: "comment", input: { document: id, body: "Spoofed comment" } },
      { tool: "reply", input: { comment: thread.id, body: "Spoofed reply" } },
      { tool: "publish", input: { document: id, note: "Spoofed note", unchanged: true } },
    ] as const;
    for (const { tool, input } of attempts) {
      const result = yield* q.agent.mcp(`matter_pdf_${tool}`, { ...input, agent: "Claude" });
      const text = result.content[0];
      if (text?.type !== "text") return yield* Effect.die("Missing refusal");
      expect.soft(JSON.parse(text.text), tool).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    }
    expect(yield* q.read(pdfService.state)).toEqual(before);
  }),
);

it.effect("each tool says what it is for and when, in at most two sentences and 240 bytes", () =>
  Effect.gen(function* () {
    const q = yield* run();
    const tools = (yield* q.tools).filter((tool) => tool.name.startsWith("matter_pdf_"));
    expect(tools).toHaveLength(8);
    for (const tool of tools) {
      const said = tool.description ?? "";
      expect(new TextEncoder().encode(said).length, tool.name).toBeLessThanOrEqual(240);
      expect(said.split(/(?<=[.!?])\s+(?=[A-Z`])/).length, tool.name).toBeLessThanOrEqual(2);
    }
  }),
);

it.effect("a notification about a long-titled document fits Matter's title, its title cut", () =>
  Effect.gen(function* () {
    const q = yield* startQuark(Quark, { provide: withoutPalette });
    const file = yield* fileAt(q.dataDir, [["Long"]]);
    const title = `A report ${"with a very long name ".repeat(9)}`.trim().slice(0, 200);
    const { document } = yield* q.agent.call(toolsService.open, { path: file, title });
    yield* q.agent.call(toolsService.comment, {
      document: document.id,
      body: "Look",
    });
    const told = q.notified.map((each) => each.title);
    expect(told.map((each) => [...each].length <= 120)).toEqual([true, true]);
    expect(told[1]).toMatch(
      /^Test client outside Matter commented on A report with a very long name .*…$/,
    );
  }),
);

it.effect(
  "a published version answers the hand-off, and keeps its own file; comments on it stay on it, page and all",
  () =>
    Effect.gen(function* () {
      const q = yield* startQuark(Quark, { provide: withoutPalette });
      const file = yield* fileAt(q.dataDir, [["Original"]]);
      const { id } = yield* q.call(pdfService.addFile, { path: file });
      yield* q.call(pdfService.setFollowing, { document: id, following: false });
      const first = yield* Effect.promise(() => readFile(file));
      yield* q.call(pdfService.handOff, { document: id, seen: null, to: "matter" });
      yield* fileAt(q.dataDir, [["Revised"], ["Second page"]]);
      yield* q.agent.call(toolsService.publish, { document: id, path: file, note: "Updated" });
      const [document] = (yield* q.read(pdfService.state)).documents;
      expect(document?.handoff).toBeUndefined();
      // Each version's own bytes, the first's too.
      expect(
        yield* Effect.promise(() => readFile(join(q.dataDir, `documents/${id}/v1.pdf`))),
      ).toEqual(first);
      const comment = yield* q.call(pdfService.comment, {
        document: id,
        version: 2,
        anchor: { kind: "page", page: 2 },
        body: "Shorter",
      });
      expect((yield* q.read(pdfService.state)).comments).toEqual([
        expect.objectContaining({ id: comment.id, version: 2, anchor: { kind: "page", page: 2 } }),
      ]);
    }),
);

it.effect("a removed document takes its versions, its threads and their pictures with it", () =>
  Effect.gen(function* () {
    const q = yield* startQuark(Quark, { provide: withoutPalette });
    const file = yield* fileAt(q.dataDir, [["Original"]]);
    const { id } = yield* q.call(pdfService.addFile, { path: file });
    const comment = yield* q.call(pdfService.comment, {
      document: id,
      version: 1,
      anchor: { kind: "page", page: 1 },
      body: "Bigger",
      snapshot: DOT_PNG,
    });
    yield* q.call(pdfService.remove, { document: id });
    const state = yield* q.read(pdfService.state);
    expect(state.documents).toEqual([]);
    expect(state.comments).toEqual([]);
    const there = (path: string) =>
      Effect.promise(() =>
        readFile(join(q.dataDir, path)).then(
          () => true,
          () => false,
        ),
      );
    expect(yield* there(`documents/${id}/v1.pdf`)).toBe(false);
    expect(yield* there(`documents/${id}/v1.text.json`)).toBe(false);
    expect(yield* there(`snapshots/${comment.id}.png`)).toBe(false);
    // The file it followed stays.
    expect(yield* there("input.pdf")).toBe(true);
  }),
);

it.effect(
  "feedback with no open threads still asks for an answer while the document is handed over",
  () =>
    Effect.gen(function* () {
      const q = yield* startQuark(Quark, { provide: withoutPalette });
      const file = yield* fileAt(q.dataDir, [["Original"]]);
      const { id } = yield* q.call(pdfService.addFile, { path: file });
      // Not handed over: nothing waits on the agent.
      expect((yield* q.agent.call(toolsService.feedback, { document: id })).next).toBe(
        "No open threads: nothing waits on you.",
      );
      yield* q.call(pdfService.handOff, { document: id, seen: null, to: "matter" });
      const { next } = yield* q.agent.call(toolsService.feedback, { document: id });
      expect(next).toContain("matter_pdf_publish");
      expect(next).toContain("unchanged: true");
    }),
);

it.effect("a file that is there but can't be read says so, apart from one that isn't there", () =>
  Effect.gen(function* () {
    const q = yield* startQuark(Quark, { provide: withoutPalette });
    // A folder is there, and no file can be read from it.
    const folder = join(q.dataDir, "drafts.pdf");
    yield* Effect.promise(() => mkdir(folder, { recursive: true }));
    expect(yield* Effect.flip(q.agent.call(toolsService.open, { path: folder }))).toMatchObject({
      code: "FILE_UNREADABLE",
      message: "drafts.pdf couldn't be read.",
    });
    expect(yield* Effect.flip(q.agent.call(toolsService.look, { path: folder }))).toMatchObject({
      code: "FILE_UNREADABLE",
    });
    expect(
      yield* Effect.flip(q.agent.call(toolsService.open, { path: join(q.dataDir, "gone.pdf") })),
    ).toMatchObject({ code: "FILE_NOT_FOUND" });
  }),
);

it.effect("a PDF protected by a password says so, and that a copy without one is needed", () =>
  Effect.gen(function* () {
    const q = yield* startQuark(Quark, { provide: withoutPalette });
    const file = join(q.dataDir, "lease.pdf");
    yield* Effect.promise(() => writeFile(file, protectedPdf("secret")));
    const protectedFile = {
      code: "PDF_PROTECTED",
      message: "lease.pdf is protected by a password.",
      guidance: "Choose a copy saved without its password.",
    };
    expect(yield* Effect.flip(q.agent.call(toolsService.open, { path: file }))).toMatchObject(
      protectedFile,
    );
    expect(yield* Effect.flip(q.agent.call(toolsService.look, { path: file }))).toMatchObject(
      protectedFile,
    );
    // A PDF that is only incomplete keeps its own words.
    const cut = join(q.dataDir, "cut.pdf");
    yield* Effect.promise(async () => writeFile(cut, (await makePdf([["Hi"]])).subarray(0, 200)));
    expect(yield* Effect.flip(q.agent.call(toolsService.open, { path: cut }))).toMatchObject({
      code: "NOT_A_PDF",
    });
  }),
);

it.effect.each([
  {
    file: "library.json",
    text: storedJson({ root: "", documents: [], comments: [], followsChecked: true }, 2),
    newer: { saved: 2, reads: 1 },
  },
  {
    file: "library.json",
    text: storedJson({ root: "", documents: [], comments: [], followsChecked: true, format: 0 }),
  },
  {
    file: "library.json",
    text: storedJson({ root: "", documents: [], comments: [], followsChecked: true, format: 2 }),
  },
  { file: "library.json", text: storedJson({ root: "", documents: [], comments: [] }) },
])("refuses incompatible $file and preserves its data", ({ file, text, newer }) =>
  Effect.gen(function* () {
    const q = yield* startQuark(Quark, { provide: withoutPalette });
    yield* q.stop;
    const path = join(q.dataDir, file);
    const before = Buffer.from(text);
    yield* Effect.promise(() => writeFile(path, before));
    const failure = Cause.squash(yield* Effect.flip(Effect.sandbox(q.restart)));
    expect(failure).toMatchObject({
      _tag: "STATE_UNREADABLE",
      file,
      ...(newer === undefined ? {} : { newer }),
    });
    expect(yield* Effect.promise(() => readFile(path))).toEqual(before);
  }),
);

it.effect.each([
  { cache: "damaged", bytes: "{broken JSON" },
  { cache: "another format", bytes: JSON.stringify({ format: 1, pages: ["Stale cache text"] }) },
  { cache: "newer format", bytes: JSON.stringify({ format: 3, pages: [] }) },
])("rebuilds a $cache page-text cache from its PDF", ({ bytes }) =>
  Effect.gen(function* () {
    const q = yield* startQuark(Quark, { provide: withoutPalette });
    const file = yield* fileAt(q.dataDir, [["Keep this text"]]);
    const { id } = yield* q.call(pdfService.addFile, { path: file });
    const path = join(q.dataDir, `documents/${id}/v1.text.json`);
    yield* Effect.promise(() => writeFile(path, bytes));
    const answer = yield* q.agent.call(toolsService.read, { document: id });
    expect(answer.pages?.[0]?.text).toContain("Keep this text");
    const rebuilt = JSON.parse(yield* Effect.promise(() => readFile(path, "utf8")));
    expect(rebuilt.format).toBe(2);
    expect(rebuilt.pages[0].text).toBe(answer.pages?.[0]?.text);
  }),
);
