import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { startQuark } from "@matter/testing";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import Quark from "../src/index.js";
import { PdfLibrary } from "../src/library.js";
import { toolsService } from "../src/service.js";
import { toolLines } from "../src/tools.js";
import { pacedByTest, withoutPalette } from "./fixtures.js";
import { manyComments } from "./large.js";

const prepared = (kind?: "following" | "empty" | "ambiguous" | "older") =>
  Effect.gen(function* () {
    let library: typeof PdfLibrary.Service | undefined;
    const q = yield* startQuark(
      {
        ...Quark,
        start: Effect.gen(function* () {
          library = yield* PdfLibrary;
          return yield* Quark.start;
        }),
      },
      { provide: Layer.merge(withoutPalette, pacedByTest().layer) },
    );
    if (!library) throw new Error("No running library");
    const active = library;
    const store = active.store;
    const seed = manyComments(2);
    const first = seed.documents[0];
    const version = first?.versions[0];
    if (!first || !version) throw new Error("No document version");
    yield* store.set({
      ...seed,
      root: q.dataDir,
      documents: [
        {
          ...first,
          title: "Cover Letter Tips",
          source: "/private/draft.pdf",
          versions: [
            { ...version, n: 1 },
            { ...version, n: 2, author: "agent" },
          ],
        },
      ],
      comments: seed.comments.map((comment) => ({ ...comment, version: 2 })),
    });
    if (kind === "following")
      yield* store.change((draft) => {
        const document = draft.documents[0];
        const latest = document?.versions.at(-1);
        if (document && latest) {
          delete document.handoff;
          latest.author = "file";
        }
      });
    if (kind === "empty")
      yield* store.change((draft) => {
        if (draft.documents[0]) draft.documents[0].versions = [];
      });
    if (kind === "ambiguous")
      yield* store.change((draft) => {
        const document = draft.documents[0];
        if (document) draft.documents.push({ ...document, id: "d0002", source: "/another.pdf" });
      });
    if (kind === "older")
      yield* store.change((draft) => {
        if (draft.comments[0]) draft.comments[0].version = 1;
      });
    const before = yield* store.get;
    const file = join(q.dataDir, "library.json");
    const bytes = yield* Effect.promise(() => readFile(file));
    return {
      q,
      store,
      check: <E>(
        line: Effect.Effect<string | undefined, E, PdfLibrary>,
        expected: string | undefined,
      ) =>
        Effect.gen(function* () {
          expect(yield* line.pipe(Effect.provideService(PdfLibrary, active))).toBe(expected);
          expect(yield* store.get).toEqual(before);
          expect(yield* Effect.promise(() => readFile(file))).toEqual(bytes);
        }),
    };
  });

it.effect(
  "open names the stored document or new file without opening it or changing the library",
  () =>
    Effect.gen(function* () {
      const { check } = yield* prepared();
      yield* check(
        toolLines.open({ path: "/private/draft.pdf", title: "Ignored title" }),
        "Open Cover Letter Tips for review",
      );
      yield* check(
        toolLines.open({ path: "/not-on-disk/new.pdf", title: "New guide" }),
        "Open New guide for review",
      );
      yield* check(toolLines.open({ path: "C:\\private\\guide.pdf" }), "Open guide.pdf for review");
      yield* check(toolLines.open({ path: "/not-on-disk/guide.pdf" }), "Open guide.pdf for review");
      yield* check(toolLines.open({ path: "/" }), undefined);
    }),
);

it.effect(
  "feedback names the handoff or continuation, falls back when absent, and changes nothing",
  () =>
    Effect.gen(function* () {
      const { check } = yield* prepared();
      yield* check(
        toolLines.feedback({ document: "d0001" }),
        "Pick up feedback on Cover Letter Tips",
      );
      yield* check(
        toolLines.feedback({ document: "cover letter tips", from: "c0001" }),
        "Read more feedback on Cover Letter Tips",
      );
      yield* check(
        toolLines.feedback({ document: "/private/draft.pdf" }),
        "Pick up feedback on Cover Letter Tips",
      );
      yield* check(toolLines.feedback({ document: "missing" }), undefined);
    }),
);

it.effect(
  "comment names the stored title and version, omits its body and quote, and changes nothing",
  () =>
    Effect.gen(function* () {
      const { check } = yield* prepared();
      const line = toolLines.comment;
      yield* check(
        line({ document: "d0001", body: "Private comment" }),
        "Comment on Cover Letter Tips, version 2",
      );
      yield* check(
        line({ document: "d0001", version: 1, page: 2, body: "Private comment" }),
        "Comment on Cover Letter Tips, version 1, page 2",
      );
      yield* check(
        line({ document: "d0001", quote: "Private quoted contents", body: "Private comment" }),
        "Comment on Cover Letter Tips, version 2 (quoted text)",
      );
      yield* check(line({ document: "missing", body: "Private comment" }), undefined);
      yield* check(line({ document: "d0001", version: 9, body: "Private comment" }), undefined);
    }),
);

it.effect(
  "reply names the comment's document and version, says its status change, and changes nothing",
  () =>
    Effect.gen(function* () {
      const { check } = yield* prepared();
      const line = toolLines.reply;
      yield* check(
        line({ comment: "c0001", body: "Private reply" }),
        "Answer a comment on Cover Letter Tips",
      );
      yield* check(
        line({ comment: "c0001", body: "Private reply", resolve: true }),
        "Answer a comment on Cover Letter Tips and resolve it",
      );
      yield* check(
        line({ comment: "c0001", body: "Private reply", resolve: false }),
        "Answer a comment on Cover Letter Tips and reopen it",
      );
      yield* check(
        line({ comment: "c0001", resolve: true }),
        "Resolve a comment on Cover Letter Tips",
      );
      yield* check(
        line({ comment: "c0001", resolve: false }),
        "Reopen a comment on Cover Letter Tips",
      );
      yield* check(line({ comment: "c0001" }), undefined);
      yield* check(line({ comment: "missing", body: "Private reply" }), undefined);
    }),
);

it.effect(
  "publish names the version or unchanged handback and real comments without changing the library",
  () =>
    Effect.gen(function* () {
      const { check } = yield* prepared();
      const line = toolLines.publish;
      yield* check(
        line({ document: "d0001", note: "Private version note", path: "/not-on-disk/new.pdf" }),
        "Publish Cover Letter Tips, version 3",
      );
      yield* check(
        line({ document: "d0001", note: "Private version note", unchanged: true }),
        "Hand Cover Letter Tips back, no new version",
      );
      yield* check(
        line({
          document: "d0001",
          note: "Private version note",
          unchanged: true,
          replies: [
            { comment: "c0001", body: "Private reply" },
            { comment: "c0002", resolve: true },
            { comment: "missing", body: "Skipped" },
          ],
        }),
        "Hand Cover Letter Tips back with 2 answers",
      );
      yield* check(
        line({
          document: "d0001",
          note: "Private version note",
          unchanged: true,
          replies: [
            { comment: "c0001", body: "Private reply" },
            { comment: "c0001", body: "Another" },
            { comment: "c0002", resolve: false },
          ],
        }),
        "Hand Cover Letter Tips back with 1 answer",
      );
      yield* check(
        line({
          document: "d0001",
          note: "Private",
          replies: [{ comment: "c0001", body: "Private" }],
        }),
        "Publish Cover Letter Tips, version 3 and answer 1 comment",
      );
      yield* check(line({ document: "missing", note: "Private version note" }), undefined);
    }),
);

it.effect("a publish after following saved the draft promises no unverified version number", () =>
  Effect.gen(function* () {
    const { check } = yield* prepared("following");
    yield* check(
      toolLines.publish({ document: "d0001", note: "Revision" }),
      "Publish changes to Cover Letter Tips",
    );
  }),
);

it.effect(
  "missing versions and ambiguous document names fall back without touching the library",
  () =>
    Effect.gen(function* () {
      const empty = yield* prepared("empty");
      yield* empty.check(toolLines.publish({ document: "d0001", note: "Revision" }), undefined);
      yield* empty.check(toolLines.comment({ document: "d0001", body: "Private" }), undefined);
      const ambiguous = yield* prepared("ambiguous");
      yield* ambiguous.check(toolLines.feedback({ document: "Cover Letter Tips" }), undefined);
      yield* ambiguous.check(
        toolLines.publish({ document: "Cover Letter Tips", note: "Revision" }),
        undefined,
      );
    }),
);

it.effect("reply names a version only for a comment on an older version", () =>
  Effect.gen(function* () {
    const { check } = yield* prepared("older");
    yield* check(
      toolLines.reply({ comment: "c0001", body: "Private" }),
      "Answer a comment on Cover Letter Tips, version 1",
    );
  }),
);

it.effect(
  "long and multiline document names keep the handback and version clauses through Matter's cleaner",
  () =>
    Effect.gen(function* () {
      const { q, store } = yield* prepared();
      for (const title of ["T".repeat(200), "Draft\nSecond line"]) {
        yield* store.change((draft) => {
          if (draft.documents[0]) draft.documents[0].title = title;
        });
        const line = yield* q.agent.describe(toolsService.publish, {
          document: "d0001",
          note: "Hand back",
          unchanged: true,
        });
        expect(line).toMatch(/^Hand .+ back, no new version$/u);
        expect([...(line ?? "")].length).toBeLessThanOrEqual(120);
        expect(line).not.toMatch(/[\r\n]/u);
        if (title.includes("\n")) expect(line).toBe("Hand Draft Second line back, no new version");
        const published = yield* q.agent.describe(toolsService.publish, {
          document: "d0001",
          note: "Revision",
          replies: [
            { comment: "c0001", body: "Answer" },
            { comment: "c0002", body: "Answer" },
          ],
        });
        expect(published).toMatch(/, version 3 and answer 2 comments$/u);
        const comment = yield* q.agent.describe(toolsService.comment, {
          document: "d0001",
          page: 2,
          body: "Comment",
        });
        expect(comment).toMatch(/, version 2, page 2$/u);
      }
    }),
);
