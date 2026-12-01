// What happens when the person or an agent acts while another change is part
// way: a filesystem call is held at its boundary (a promise the test lets
// go), the other change is made meanwhile, and what was saved is read back.
import { createHash } from "node:crypto";
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { Agents, type Person } from "@matter/sdk/backend";
import { startQuark } from "@matter/testing";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { vi } from "vitest";
import Quark from "../src/index.js";
import { PdfLibrary } from "../src/library.js";
import { pdfService, toolsService } from "../src/service.js";
import {
  DOT_PNG,
  makePdf,
  notifying,
  pacedByTest,
  toldAtOnce,
  withoutPalette,
} from "./fixtures.js";

/** A promise the test opens: what a held call waits on. */
const gate = () => {
  let open = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
};

/** The calls held now: the next `count` of a kind on a matching path, after `skip` let by. */
const held = vi.hoisted(() => {
  type Gate = { readonly open: () => void; readonly opened: Promise<void> };
  type Hold = {
    readonly call: string;
    readonly matches: (path: string) => boolean;
    readonly failure: Error | undefined;
    readonly after: boolean;
    skip: number;
    count: number;
    readonly entered: Gate;
    readonly released: Gate;
  };
  let hold: Hold | undefined;
  return {
    set(made: Hold) {
      hold = made;
    },
    async through<A>(call: string, path: unknown, real: () => Promise<A>): Promise<A> {
      const now = hold;
      if (!now || now.call !== call || !now.matches(String(path))) return real();
      if (now.skip > 0) {
        now.skip -= 1;
        return real();
      }
      now.count -= 1;
      if (now.count === 0) {
        hold = undefined;
        now.entered.open();
      }
      if (now.after) {
        const done = await real();
        await now.released.opened;
        return done;
      }
      await now.released.opened;
      if (now.failure) throw now.failure;
      return real();
    },
  };
});

/** Holds the next `count` of `call` on a matching path, after `skip` of them,
 * until `release`, then makes them, or fails them with `failure`; or, with
 * `after`, makes them first and holds their answer. `entered` once all have come. */
const hold = (
  call: string,
  matches: (path: string) => boolean,
  {
    failure,
    after = false,
    count = 1,
    skip = 0,
  }: {
    readonly failure?: Error;
    readonly after?: boolean;
    readonly count?: number;
    readonly skip?: number;
  } = {},
) => {
  const entered = gate();
  const released = gate();
  held.set({ call, matches, failure, after, skip, count, entered, released });
  return { entered: Effect.promise(() => entered.opened), release: released.open };
};

vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  const through =
    (call: string, real: (...all: never[]) => Promise<unknown>) =>
    (...all: never[]) =>
      held.through(call, all[0], () => real(...all));
  return {
    ...fs,
    readFile: through("readFile", fs.readFile),
    writeFile: through("writeFile", fs.writeFile),
    stat: through("stat", fs.stat),
  };
});

const pdfAt = Effect.fn(function* (folder: string, name: string, line: string) {
  const file = join(folder, name);
  yield* Effect.promise(async () => writeFile(file, await makePdf([[line]])));
  return file;
});
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** PDF's own library, whose next saved change that leaves `holds` true of it
 * is held once, written already, in the fiber that made it: `entered` with
 * that fiber, so a test can cut it short there, then `release`. */
const holdingChange = (
  holds: (library: Effect.Success<(typeof PdfLibrary.Service)["store"]["get"]>) => boolean,
) => {
  const entered = gate();
  const released = gate();
  let armed = true;
  let maker: Fiber.Fiber<unknown, unknown> | undefined;
  const layer = Layer.effect(
    PdfLibrary,
    Effect.map(PdfLibrary, (library) => ({
      ...library,
      store: {
        ...library.store,
        change: (change: Parameters<typeof library.store.change>[0]) =>
          Effect.gen(function* () {
            yield* library.store.change(change);
            if (!armed || !holds(yield* library.store.get)) return;
            armed = false;
            maker = Fiber.getCurrent();
            entered.open();
            yield* Effect.promise(() => released.opened);
          }),
      },
    })),
  );
  return {
    layer,
    entered: Effect.map(
      Effect.promise(() => entered.opened),
      () => maker as Fiber.Fiber<unknown, unknown>,
    ),
    release: released.open,
  };
};

/** A document opened by the person from `draft.pdf`, not following it, so
 * only what the test does makes versions. */
const opened = Effect.fn(function* (
  person: Layer.Layer<Person, never, Person> | Layer.Layer<never> = Layer.empty,
) {
  const q = yield* startQuark(Quark, { provide: Layer.merge(withoutPalette, person) });
  const draft = yield* pdfAt(q.dataDir, "draft.pdf", "First");
  const { id } = yield* q.call(pdfService.addFile, { path: draft });
  yield* q.call(pdfService.setFollowing, { document: id, following: false });
  return { q, id, draft };
});

it.effect("a publish cancelled while its file is written saves that version whole", () =>
  Effect.gen(function* () {
    const { q, id } = yield* opened();
    const second = yield* pdfAt(q.dataDir, "second.pdf", "Second");
    const third = yield* pdfAt(q.dataDir, "third.pdf", "Third");
    const writing = hold("writeFile", (path) => path.endsWith(join(id, "v2.pdf")));
    const cancelled = yield* q.agent
      .call(toolsService.publish, { document: id, path: second, note: "Second" })
      .pipe(Effect.forkScoped);
    yield* writing.entered;
    // Cancelled once its first byte is on its way: the cancel waits for its record.
    const cancelling = yield* Effect.forkScoped(Fiber.interrupt(cancelled));
    writing.release();
    yield* Fiber.join(cancelling);
    yield* q.agent.call(toolsService.publish, { document: id, path: third, note: "Third" });
    const versions = (yield* q.read(pdfService.state)).documents[0]?.versions ?? [];
    expect(versions.map((each) => each.n)).toEqual([1, 2, 3]);
    expect(versions[1]?.sha256).toBe(sha256(yield* Effect.promise(() => readFile(second))));
    for (const version of versions)
      expect(sha256(yield* Effect.promise(() => readFile(join(q.dataDir, version.file))))).toBe(
        version.sha256,
      );
  }),
);

it.effect("a comment made as its document is removed isn't kept, nor is its picture", () =>
  Effect.gen(function* () {
    const { q, id } = yield* opened();
    const picturing = hold("writeFile", (path) => path.includes("snapshots"));
    const commenting = yield* q
      .call(pdfService.comment, {
        document: id,
        version: 1,
        anchor: { kind: "page", page: 1 },
        body: "Bigger title",
        snapshot: DOT_PNG,
      })
      .pipe(Effect.flip, Effect.forkScoped);
    yield* picturing.entered;
    yield* q.call(pdfService.remove, { document: id });
    picturing.release();
    expect((yield* Fiber.join(commenting)).code).toBe("DOCUMENT_NOT_FOUND");
    expect((yield* q.read(pdfService.state)).comments).toEqual([]);
    expect(
      yield* Effect.promise(() => readdir(join(q.dataDir, "snapshots")).catch(() => [])),
    ).toEqual([]);
  }),
);

it.effect("a thread deleted while its publish reads the PDF is passed over, not the publish", () =>
  Effect.gen(function* () {
    const { q, id } = yield* opened();
    const thread = yield* q.call(pdfService.comment, {
      document: id,
      version: 1,
      anchor: { kind: "version" },
      body: "Shorter",
    });
    const kept = yield* q.call(pdfService.comment, {
      document: id,
      version: 1,
      anchor: { kind: "version" },
      body: "Warmer",
    });
    const second = yield* pdfAt(q.dataDir, "second.pdf", "Second");
    const reading = hold("readFile", (path) => path === second);
    const publishing = yield* q.agent
      .call(toolsService.publish, {
        document: id,
        path: second,
        note: "Shorter and warmer",
        replies: [
          { comment: thread.id, body: "Shortened" },
          { comment: kept.id, body: "Warmed" },
        ],
      })
      .pipe(Effect.forkScoped);
    yield* reading.entered;
    yield* q.call(pdfService.deleteComment, { comment: thread.id });
    reading.release();
    const published = yield* Fiber.join(publishing);
    expect(published).toMatchObject({
      version: 2,
      resolved: [kept.id],
      skipped: [thread.id],
    });
    expect((yield* q.read(pdfService.state)).comments).toMatchObject([
      { id: kept.id, status: "resolved", replies: [{ body: "Warmed" }] },
    ]);
  }),
);

it.effect("a document removed as its version is announced is the publish's failure", () =>
  Effect.gen(function* () {
    const told = gate();
    const announcing = gate();
    const { q, id } = yield* opened(
      notifying(() =>
        Effect.promise(() => {
          told.open();
          return announcing.opened;
        }),
      ),
    );
    const second = yield* pdfAt(q.dataDir, "second.pdf", "Second");
    const publishing = yield* q.agent
      .call(toolsService.publish, { document: id, path: second, note: "Second" })
      .pipe(Effect.flip, Effect.forkScoped);
    yield* Effect.promise(() => told.opened);
    yield* q.call(pdfService.remove, { document: id });
    announcing.open();
    expect((yield* Fiber.join(publishing)).code).toBe("DOCUMENT_NOT_FOUND");
  }),
);

/** A run following `draft.pdf`, whose looks the test makes itself. */
const followed = Effect.fn(function* (
  library: Layer.Layer<PdfLibrary, never, PdfLibrary> | Layer.Layer<never> = Layer.empty,
) {
  const checks = pacedByTest();
  const q = yield* startQuark(Quark, {
    provide: Layer.mergeAll(withoutPalette, checks.layer, toldAtOnce, library),
  });
  const draft = yield* pdfAt(q.dataDir, "draft.pdf", "First");
  const { id } = yield* q.call(pdfService.addFile, { path: draft });
  return { q, id, draft, look: checks.now };
});

it.effect("a document handed to an agent while its file is read keeps that file as a draft", () =>
  Effect.gen(function* () {
    const { q, id, draft, look } = yield* followed();
    yield* pdfAt(q.dataDir, "draft.pdf", "The agent's rebuild");
    const reading = hold("readFile", (path) => path === draft);
    const looking = yield* Effect.forkScoped(look);
    yield* reading.entered;
    yield* q.call(pdfService.handOff, { document: id, seen: null, to: "matter" });
    reading.release();
    yield* Fiber.join(looking);
    const [document] = (yield* q.read(pdfService.state)).documents;
    expect(document?.versions).toHaveLength(1);
    expect(document?.handoff).toBeDefined();
  }),
);

it.effect("a followed file that couldn't be read is read again at the next look", () =>
  Effect.gen(function* () {
    const { q, draft, look } = yield* followed();
    yield* pdfAt(q.dataDir, "draft.pdf", "Rebuilt");
    const refused = Object.assign(new Error("Not allowed"), { code: "EACCES" });
    const reading = hold("readFile", (path) => path === draft, { failure: refused });
    reading.release();
    yield* look;
    expect((yield* q.read(pdfService.state)).documents[0]?.followProblem).toBe(
      "Its file can't be read.",
    );
    yield* look;
    const [document] = (yield* q.read(pdfService.state)).documents;
    expect(document?.versions).toHaveLength(2);
    expect(document?.followProblem).toBeUndefined();
  }),
);

it.effect(
  "a followed file its folder won't let PDF see says it can't be read, not that it's gone",
  () =>
    Effect.gen(function* () {
      const { q, draft, look } = yield* followed();
      const refused = Object.assign(new Error("Not allowed"), { code: "EACCES" });
      hold("stat", (path) => path === draft, { failure: refused }).release();
      yield* look;
      expect((yield* q.read(pdfService.state)).documents[0]?.followProblem).toBe(
        "Its file can't be read.",
      );
    }),
);

it.effect("two opens of one new PDF at once make one document", () =>
  Effect.gen(function* () {
    const q = yield* startQuark(Quark, { provide: withoutPalette });
    const file = yield* pdfAt(q.dataDir, "report.pdf", "Report");
    // Both have read the file before either looks for its document.
    const reading = hold("readFile", (path) => path === file, { count: 2 });
    const opening = yield* Effect.forkScoped(
      Effect.all(
        [
          q.agent.call(toolsService.open, { path: file }),
          q.call(pdfService.addFile, { path: file }),
        ],
        {
          concurrency: 2,
        },
      ),
    );
    yield* reading.entered;
    reading.release();
    const [byAgent, byPerson] = yield* Fiber.join(opening);
    expect(byPerson.id).toBe(byAgent.document.id);
    const { documents } = yield* q.read(pdfService.state);
    expect(documents.map((each) => each.versions.length)).toEqual([1]);
  }),
);

it.effect("an old file put back while PDF looks on is its next version", () =>
  Effect.gen(function* () {
    const { q, draft, look } = yield* followed();
    const first = yield* Effect.promise(() => readFile(draft));
    yield* pdfAt(q.dataDir, "draft.pdf", "Second");
    yield* look;
    // The person puts the first file back: a change like any other, in this run.
    yield* Effect.promise(() => writeFile(draft, first));
    yield* look;
    const [document] = (yield* q.read(pdfService.state)).documents;
    expect(document?.versions.map((each) => each.sha256)).toEqual([
      sha256(first),
      expect.not.stringMatching(sha256(first)),
      sha256(first),
    ]);
  }),
);

it.effect(
  "a document handed over while a version of its file is being saved stays handed over",
  () =>
    Effect.gen(function* () {
      const { q, id, look } = yield* followed();
      yield* pdfAt(q.dataDir, "draft.pdf", "Second");
      const saving = hold("writeFile", (path) => path.endsWith("v2.pdf"));
      const looking = yield* Effect.forkScoped(look);
      yield* saving.entered;
      // Waits its turn behind the save, so the save can't take it for answered.
      const handing = yield* Effect.forkScoped(
        q.call(pdfService.handOff, { document: id, seen: null, to: "matter" }),
      );
      saving.release();
      yield* Fiber.join(looking);
      yield* Fiber.join(handing);
      const [document] = (yield* q.read(pdfService.state)).documents;
      expect(document?.versions).toHaveLength(2);
      expect(document?.handoff).toBeDefined();
    }),
);

it.effect(
  "a PDF whose first version couldn't be saved leaves no document, after a restart too",
  () =>
    Effect.gen(function* () {
      const q = yield* startQuark(Quark, { provide: withoutPalette });
      const file = yield* pdfAt(q.dataDir, "new.pdf", "First");
      const full = Object.assign(new Error("No space left"), { code: "ENOSPC" });
      hold("writeFile", (path) => path.endsWith("v1.pdf"), { failure: full }).release();
      expect(
        yield* Effect.flip(q.agent.call(toolsService.open, { path: file, follow: false })),
      ).toMatchObject({ _tag: "PDF_IO" });
      expect((yield* q.read(pdfService.state)).documents).toEqual([]);
      yield* q.restart;
      expect((yield* q.read(pdfService.state)).documents).toEqual([]);
      // Opened again, it is one document with its first version.
      const { document } = yield* q.agent.call(toolsService.open, { path: file, follow: false });
      expect(document.versions).toBe(1);
    }),
);

it.effect(
  "an open cut short once its document's row is saved leaves no document, after a restart too",
  () =>
    Effect.gen(function* () {
      const saved = holdingChange(({ documents }) =>
        documents.some((each) => each.versions.length === 0),
      );
      const q = yield* startQuark(Quark, { provide: Layer.merge(withoutPalette, saved.layer) });
      const file = yield* pdfAt(q.dataDir, "new.pdf", "First");
      yield* Effect.forkScoped(Effect.exit(q.call(pdfService.addFile, { path: file })));
      // Its row saved, its first version not begun: the open is cut short.
      const opening = yield* saved.entered;
      const cutting = yield* Effect.forkScoped(Fiber.interrupt(opening), {
        startImmediately: true,
      });
      saved.release();
      yield* Fiber.join(cutting);
      expect((yield* q.read(pdfService.state)).documents).toEqual([]);
      yield* q.restart;
      expect((yield* q.read(pdfService.state)).documents).toEqual([]);
      expect(
        yield* Effect.promise(() => readdir(join(q.dataDir, "documents")).catch(() => [])),
      ).toEqual([]);
    }),
);

it.effect("a followed file that went and came back as it once was is its next version", () =>
  Effect.gen(function* () {
    const { q, draft, look } = yield* followed();
    const first = yield* Effect.promise(() => readFile(draft));
    yield* pdfAt(q.dataDir, "draft.pdf", "Second");
    yield* look;
    yield* Effect.promise(() => rm(draft));
    yield* look;
    expect((yield* q.read(pdfService.state)).documents[0]?.followProblem).toBeDefined();
    yield* Effect.promise(() => writeFile(draft, first));
    yield* look;
    const [document] = (yield* q.read(pdfService.state)).documents;
    expect(document?.versions.map((each) => each.sha256).at(-1)).toBe(sha256(first));
    expect(document?.versions).toHaveLength(3);
    expect(document?.followProblem).toBeUndefined();
  }),
);

it.effect("an agent that reads the feedback as it is told of a hand-off has picked it up", () =>
  Effect.gen(function* () {
    let told: Effect.Effect<void> = Effect.void;
    const toldThen = Layer.effect(
      Agents,
      Effect.map(Agents, (agents) => ({ ...agents, tell: () => Effect.suspend(() => told) })),
    );
    const q = yield* startQuark(Quark, { provide: Layer.merge(withoutPalette, toldThen) });
    const draft = yield* pdfAt(q.dataDir, "draft.pdf", "First");
    const { id } = yield* q.call(pdfService.addFile, { path: draft });
    told = Effect.orDie(Effect.asVoid(q.agent.call(toolsService.feedback, { document: id })));
    yield* q.call(pdfService.handOff, { document: id, seen: null, to: "matter" });
    expect((yield* q.read(pdfService.state)).documents[0]?.handoff).toMatchObject({
      picker: { kind: "outside", name: "Test client" },
    });
  }),
);

it.effect("following turned off while the file's version is saved takes effect after it", () =>
  Effect.gen(function* () {
    const { q, id, look } = yield* followed();
    yield* pdfAt(q.dataDir, "draft.pdf", "Second");
    const writing = hold("writeFile", (path) => path.endsWith(join(id, "v2.pdf")));
    const looking = yield* Effect.forkScoped(look);
    yield* writing.entered;
    // The versions there as following first reads off.
    const offWith = yield* Effect.forkScoped(
      q.until(pdfService.state, ({ documents }) => documents[0]?.following === false),
    );
    const turning = yield* Effect.forkScoped(
      q.call(pdfService.setFollowing, { document: id, following: false }),
    );
    writing.release();
    yield* Fiber.join(turning);
    yield* Fiber.join(looking);
    expect((yield* Fiber.join(offWith)).documents[0]?.versions).toHaveLength(2);
  }),
);

it.effect(
  "a publish of another file cut short once its version is saved leaves following off",
  () =>
    Effect.gen(function* () {
      const saved = holdingChange(({ documents }) => documents[0]?.versions.length === 2);
      const { q, id, look } = yield* followed(saved.layer);
      const elsewhere = yield* pdfAt(q.dataDir, "elsewhere.pdf", "Built elsewhere");
      yield* Effect.forkScoped(
        Effect.exit(
          q.agent.call(toolsService.publish, { document: id, path: elsewhere, note: "Second" }),
        ),
      );
      // v2's record is saved: the publish is cut short there.
      const publishing = yield* saved.entered;
      const cutting = yield* Effect.forkScoped(Fiber.interrupt(publishing), {
        startImmediately: true,
      });
      saved.release();
      yield* Fiber.join(cutting);
      expect((yield* q.read(pdfService.state)).documents[0]?.following).toBe(false);
      // After a restart, the followed file, v1's still, doesn't come back over v2.
      yield* q.restart;
      yield* look;
      const [document] = (yield* q.read(pdfService.state)).documents;
      expect(document?.versions.map((each) => each.note)).toEqual([undefined, "Second"]);
    }),
);
