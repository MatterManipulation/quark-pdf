// Each document as a gluon of kind `document`: found and described through
// Matter's hub, described again as it changes, gone once removed, and held by
// another quark whose agent names it by the id PDF's tools answer.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "@effect/vitest";
import type { GluonState } from "@matter/sdk";
import { runQuark } from "@matter/testing";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { DocumentGluon } from "../src/gluon.js";
import { pdfService, toolsService } from "../src/service.js";
import { Other } from "./fixtures/other-quark/src/index.js";
import { makePdf } from "./fixtures.js";

const PDF = fileURLToPath(new URL("..", import.meta.url));

/** A PDF titled `title` at `name` in `root`, saying `line`. */
const pdfAt = (root: string, name: string, title: string, line = title) =>
  Effect.promise(async () => {
    const path = join(root, name);
    await writeFile(path, await makePdf([[line]], title));
    return path;
  });

it.effect(
  "a document is a gluon: found by its title or file, newest first, described by its version and whether an agent has it, gone once removed",
  () =>
    Effect.gen(function* () {
      const q = yield* runQuark({ folder: PDF });
      const report = (yield* q.agent.call(toolsService.open, {
        path: yield* pdfAt(q.dataDir, "q3-figures.pdf", "Annual report"),
        follow: false,
      })).document.id;
      const lease = (yield* q.agent.call(toolsService.open, {
        path: yield* pdfAt(q.dataDir, "lease.pdf", "Lease"),
        follow: false,
      })).document.id;
      const all = yield* q.searchGluons("pdf", { limit: 10 });
      expect(all.items).toMatchObject([
        { kind: "document", id: lease, title: "Lease" },
        { kind: "document", id: report, title: "Annual report" },
      ]);
      expect((yield* q.searchGluons("pdf", { limit: 1 })).more).toBe(true);
      // By the file's name as well as the title.
      for (const query of ["annual", "q3-fig"])
        expect(
          (yield* q.searchGluons("pdf", { query, limit: 10 })).items.map((item) => item.id),
        ).toEqual([report]);
      expect(yield* q.call(DocumentGluon.describe, { id: report })).toEqual({
        title: "Annual report",
        status: "v1",
      });

      // Whoever holds it hears each change to what it says, and that it went.
      const [held] = (yield* q.searchGluons("pdf", { query: "annual", limit: 1 })).items;
      if (!held) throw new Error("No gluon for the report");
      const heard = (expected: (state: GluonState | null) => boolean) =>
        Effect.gen(function* () {
          const done = yield* Deferred.make<void>();
          yield* q.watchGluon(held, (state) => {
            if (expected(state)) Deferred.doneUnsafe(done, Effect.void);
          });
          return done;
        });
      const statusIs = (status: string) => (state: GluonState | null) =>
        state?.type === "described" && state.description.status === status;
      const second = yield* heard(statusIs("v2"));
      yield* q.agent.call(toolsService.publish, {
        document: report,
        path: yield* pdfAt(q.dataDir, "q3-figures.pdf", "Annual report", "Revised"),
        note: "Revised",
      });
      yield* Deferred.await(second);
      const handed = yield* heard(statusIs("v2 · Handed to Matter"));
      yield* q.call(pdfService.comment, {
        document: report,
        version: 2,
        anchor: { kind: "version" },
        body: "Shorter",
      });
      const agent = (yield* q.read(pdfService.state)).documents.find((each) => each.id === report)
        ?.agent?.id;
      yield* q.call(pdfService.handOff, { document: report, seen: agent ?? null, to: "matter" });
      yield* Deferred.await(handed);
      const gone = yield* heard((state) => state?.type === "gone");
      yield* q.call(pdfService.remove, { document: report });
      yield* Deferred.await(gone);
      expect(yield* q.call(DocumentGluon.describe, { id: report })).toEqual({ gone: true });
    }),
);

it.effect(
  "another quark's agent holds a document by the id PDF's tools answer, as Matter stamps it",
  () =>
    Effect.gen(function* () {
      const q = yield* runQuark({
        folder: fileURLToPath(new URL("./fixtures/other-quark/", import.meta.url)),
        providers: [PDF],
      });
      const opened = yield* q.agent.call(toolsService.open, {
        path: yield* pdfAt(q.dataDir, "cv.pdf", "Curriculum vitae"),
        follow: false,
      });
      const id = opened.document.id;
      // The id the answer names is the one an agent passes on.
      expect(opened.next).toContain(`{quark: "pdf", kind: "document", id: "${id}"}`);
      const held = yield* q.agent.call(Other.hold, { quark: "pdf", kind: "document", id });
      expect(held).toMatchObject({
        quark: { id: "pdf", title: "PDF" },
        kind: "document",
        id,
        title: "Curriculum vitae",
      });
      const missing = yield* q.agent
        .call(Other.hold, { quark: "pdf", kind: "document", id: "no-such-document" })
        .pipe(Effect.flip);
      expect(missing.code).toBe("GLUON_GONE");
    }),
);
