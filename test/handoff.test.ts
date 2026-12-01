// Whom Hand to agent tells: the agent that made the document's latest
// version an agent made, in its own conversation, or Matter's own agent for
// a document the person added. The window says whom it showed, and any
// drift is refused; one gone is said, never replaced.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "@effect/vitest";
import { type CallAgentChange, StateWriteFailed } from "@matter/sdk";
import { Agents, type Person } from "@matter/sdk/backend";
import { runQuark, startQuark } from "@matter/testing";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import Quark from "../src/index.js";
import { PdfLibrary } from "../src/library.js";
import { pdfService, toolsService } from "../src/service.js";
import { Other } from "./fixtures/other-quark/src/index.js";
import { makePdf, notifying, pacedByTest, withoutPalette } from "./fixtures.js";

/** PDF run on the test's clock, with what Matter says of agents that called
 * it coming from `changes`, as a test offers it; `extra` stands in for more
 * where a test needs it. */
const running = (
  extra:
    | Layer.Layer<PdfLibrary | Person, never, PdfLibrary | Person>
    | Layer.Layer<never> = Layer.empty,
) =>
  Effect.gen(function* () {
    const changes = yield* Queue.unbounded<CallAgentChange>();
    const heard = Layer.effect(
      Agents,
      Effect.map(Agents, (agents) => ({ ...agents, changes: Stream.fromQueue(changes) })),
    );
    const q = yield* startQuark(Quark, {
      provide: Layer.mergeAll(withoutPalette, pacedByTest().layer, heard, extra),
    });
    /** A PDF at `name` in its data folder, saying `line`. */
    const pdf = (name: string, line: string) =>
      Effect.promise(async () => {
        const path = join(q.dataDir, name);
        await writeFile(path, await makePdf([[line]]));
        return path;
      });
    /** The person's comment on the latest version of `document`. */
    const comment = (document: string) =>
      Effect.gen(function* () {
        const doc = (yield* q.read(pdfService.state)).documents.find(
          (each) => each.id === document,
        );
        yield* q.call(pdfService.comment, {
          document,
          version: doc?.versions.at(-1)?.n ?? 1,
          anchor: { kind: "version" },
          body: "Shorter, please",
        });
      });
    const documentOf = (id: string) =>
      Effect.map(q.read(pdfService.state), ({ documents }) =>
        documents.find((each) => each.id === id),
      );
    /** What the window shows of `id` now: its agent's id, or none. */
    const seenOf = (id: string) => Effect.map(documentOf(id), (doc) => doc?.agent?.id ?? null);
    const told = () => q.agents.messages.map(({ text: _, ...to }) => to);
    return { q, changes, pdf, comment, documentOf, seenOf, told };
  });

/** A document one of PDF's own agents, `key`, opened. */
const openedBy = (run: Effect.Success<ReturnType<typeof running>>, key: string, line = "Report") =>
  Effect.gen(function* () {
    const opened = yield* run.q
      .ownAgent(key)
      .call(toolsService.open, { path: yield* run.pdf(`${key}.pdf`, line), follow: false });
    return opened.document.id;
  });

it.effect("a document an agent made is handed to that agent, not Matter's", () =>
  Effect.gen(function* () {
    const run = yield* running();
    const id = yield* openedBy(run, "writer");
    yield* run.comment(id);
    const seen = yield* run.seenOf(id);
    yield* run.q.call(pdfService.handOff, { document: id, seen, to: "agent" });
    expect(run.told()).toEqual([{ kind: "quark", key: "writer" }]);
    const agent = (yield* run.documentOf(id))?.agent;
    expect(agent).toMatchObject({ kind: "quark", name: "writer" });
    expect((yield* run.documentOf(id))?.handoff?.to).toEqual(agent);
  }),
);

it.effect("a document the person added is handed to Matter's own agent", () =>
  Effect.gen(function* () {
    const run = yield* running();
    const mine = yield* run.pdf("mine.pdf", "Mine");
    const { id } = yield* run.q.call(pdfService.addFile, { path: mine });
    yield* run.comment(id);
    yield* run.q.call(pdfService.handOff, { document: id, seen: null, to: "matter" });
    expect(run.told()).toEqual([{ kind: "matter" }]);
    const document = yield* run.documentOf(id);
    expect(document?.agent).toBeUndefined();
    expect(document?.handoff?.to).toBeUndefined();
  }),
);

it.effect("a press for Matter's agent is refused once an agent made a version meanwhile", () =>
  Effect.gen(function* () {
    const run = yield* running();
    const mine = yield* run.pdf("mine.pdf", "Mine");
    const { id } = yield* run.q.call(pdfService.addFile, { path: mine });
    yield* run.comment(id);
    // The window shows "Hand to Matter"; before the press an agent publishes.
    yield* run.q.ownAgent("writer").call(toolsService.publish, {
      document: id,
      path: yield* run.pdf("revised.pdf", "Revised"),
      note: "Revised",
    });
    const refused = yield* run.q
      .call(pdfService.handOff, { document: id, seen: null, to: "matter" })
      .pipe(Effect.flip);
    expect(refused.code).toBe("AGENT_CHANGED");
    expect(run.told()).toEqual([]);
    expect((yield* run.documentOf(id))?.handoff).toBeUndefined();
  }),
);

it.effect("the agent that publishes the next version is the one handed to", () =>
  Effect.gen(function* () {
    const run = yield* running();
    const id = yield* openedBy(run, "writer", "First");
    const published = yield* run.q.ownAgent("editor").call(toolsService.publish, {
      document: id,
      path: yield* run.pdf("revised.pdf", "Second"),
      note: "Revised",
    });
    yield* run.comment(id);
    const seen = yield* run.seenOf(id);
    yield* run.q.call(pdfService.handOff, { document: id, seen, to: "agent" });
    expect(run.told()).toEqual([{ kind: "quark", key: "editor" }]);
    expect((yield* run.documentOf(id))?.agent).toMatchObject({ kind: "quark", name: "editor" });
    // The editor is told it hears of the next hand-over itself.
    expect(published.next).toContain("Matter tells you here");
  }),
);

it.effect("a gone agent is said and Matter's is offered, with nothing told meanwhile", () =>
  Effect.gen(function* () {
    const run = yield* running();
    const id = yield* openedBy(run, "writer");
    yield* run.comment(id);
    const seen = yield* run.seenOf(id);
    if (!seen) return expect.unreachable("the writer is the document's agent");
    // Matter says the writer's conversation was deleted.
    yield* Queue.offer(run.changes, { agent: seen, gone: true });
    yield* run.q.until(pdfService.state, ({ documents }) => documents[0]?.agent?.gone === true);
    expect(run.told()).toEqual([]);
    // The person's choice as they saw it before it went: refused, nothing told.
    const refused = yield* run.q
      .call(pdfService.handOff, { document: id, seen, to: "agent" })
      .pipe(Effect.flip);
    expect(refused.code).toBe("AGENT_GONE");
    expect(refused.message).toBe("writer in quark is gone.");
    expect(run.told()).toEqual([]);
    expect((yield* run.documentOf(id))?.handoff).toBeUndefined();
    // Matter's own agent, as the person chooses it.
    yield* run.q.call(pdfService.handOff, { document: id, seen, to: "matter" });
    expect(run.told()).toEqual([{ kind: "matter" }]);
    // A live agent's version makes it the document's agent again, and an
    // offer of Matter shown before it is refused.
    yield* run.q.call(pdfService.takeBack, { document: id });
    yield* run.q.ownAgent("editor").call(toolsService.publish, {
      document: id,
      path: yield* run.pdf("revised.pdf", "Revised"),
      note: "Revised",
    });
    expect((yield* run.documentOf(id))?.agent).toMatchObject({ name: "editor" });
    expect((yield* run.documentOf(id))?.agent?.gone).toBeUndefined();
    const stale = yield* run.q
      .call(pdfService.handOff, { document: id, seen, to: "matter" })
      .pipe(Effect.flip);
    expect(stale.code).toBe("AGENT_CHANGED");
    expect(run.told()).toEqual([{ kind: "matter" }]);
  }),
);

it.effect(
  "an answer with no change, its agent gone, says the next hand-over goes to Matter's",
  () =>
    Effect.gen(function* () {
      const run = yield* running();
      const id = yield* openedBy(run, "writer");
      yield* run.comment(id);
      const seen = yield* run.seenOf(id);
      if (!seen) return expect.unreachable("the writer is the document's agent");
      yield* Queue.offer(run.changes, { agent: seen, gone: true });
      yield* run.q.until(pdfService.state, ({ documents }) => documents[0]?.agent?.gone === true);
      const answered = yield* run.q
        .ownAgent("editor")
        .call(toolsService.publish, { document: id, note: "Nothing to change", unchanged: true });
      expect(answered.next).toContain(
        "The agent that made its latest version, writer in quark, is gone: when they hand it over, Matter tells its own agent.",
      );
    }),
);

it.effect("a tell Matter refuses as gone takes the hand-off back and says why", () =>
  Effect.gen(function* () {
    const run = yield* running();
    const id = yield* openedBy(run, "writer");
    // The library names an earlier life of the writer's conversation, as one
    // deleted while PDF wasn't running leaves it: Matter heard nothing to say.
    const file = join(run.q.dataDir, "library.json");
    const kept = JSON.parse(yield* Effect.promise(() => readFile(file, "utf8")));
    const earlier = kept.data.documents[0].agent.id.replace(/[0-9a-f]{32}$/, "0".repeat(32));
    kept.data.documents[0].agent.id = earlier;
    yield* Effect.promise(() => writeFile(file, JSON.stringify(kept)));
    yield* run.q.restart;
    yield* run.comment(id);
    const refused = yield* run.q
      .call(pdfService.handOff, { document: id, seen: earlier, to: "agent" })
      .pipe(Effect.flip);
    expect(refused.code).toBe("AGENT_GONE");
    expect(refused.message).toBe("writer in quark is gone.");
    const document = yield* run.documentOf(id);
    expect(document?.handoff).toBeUndefined();
    expect(document?.agent?.gone).toBe(true);
    expect(run.told()).toEqual([]);
  }),
);

it.effect(
  "a hand-off to an agent outside Matter waits for it, and Matter's may take it instead",
  () =>
    Effect.gen(function* () {
      const run = yield* running();
      const opened = yield* run.q.agent.call(toolsService.open, {
        path: yield* run.pdf("report.pdf", "Report"),
        follow: false,
      });
      // Nothing tells it: it reads the feedback when the person says.
      expect(opened.next).toContain("Matter can't tell an agent outside it");
      const id = opened.document.id;
      yield* run.comment(id);
      const seen = yield* run.seenOf(id);
      const agent = (yield* run.documentOf(id))?.agent;
      expect(agent).toMatchObject({ kind: "outside", name: "Test client" });
      yield* run.q.call(pdfService.handOff, { document: id, seen, to: "agent" });
      expect(run.told()).toEqual([]);
      expect((yield* run.documentOf(id))?.handoff?.to).toEqual(agent);
      yield* run.q.agent.call(toolsService.feedback, { document: id, pictures: "none" });
      expect((yield* run.documentOf(id))?.handoff?.picker).toEqual(agent);
      // After a restart its session may be dead: Matter's own agent is offered too.
      yield* run.q.call(pdfService.takeBack, { document: id });
      yield* run.q.call(pdfService.handOff, { document: id, seen, to: "matter" });
      expect(run.told()).toEqual([{ kind: "matter" }]);
    }),
);

it.effect("who holds a hand-off is the agent that picked it up, gone or not", () =>
  Effect.gen(function* () {
    const run = yield* running();
    const id = yield* openedBy(run, "writer");
    yield* run.comment(id);
    const writer = yield* run.seenOf(id);
    if (!writer) return expect.unreachable("the writer is the document's agent");
    yield* run.q.call(pdfService.handOff, { document: id, seen: writer, to: "agent" });
    // The editor picks it up, then the writer it was handed to goes.
    yield* run.q.ownAgent("editor").call(toolsService.feedback, { document: id, pictures: "none" });
    const picker = (yield* run.documentOf(id))?.handoff?.picker;
    expect(picker).toMatchObject({ kind: "quark", name: "editor" });
    if (!picker) return expect.unreachable("the editor picked it up");
    yield* Queue.offer(run.changes, { agent: writer, gone: true });
    yield* run.q.until(pdfService.state, ({ documents }) => documents[0]?.agent?.gone === true);
    expect((yield* run.documentOf(id))?.handoff?.picker?.gone).toBeUndefined();
    // Then the editor goes: the one that holds it is gone.
    yield* Queue.offer(run.changes, { agent: picker.id, gone: true });
    const held = yield* run.q.until(
      pdfService.state,
      ({ documents }) => documents[0]?.handoff?.picker?.gone === true,
    );
    expect(held.documents[0]?.handoff?.picker?.name).toBe("editor");
  }),
);

it.effect("a gone agent whose documents couldn't be saved is refused, said, and saved later", () =>
  Effect.gen(function* () {
    let failing = false;
    const flaky = Layer.effect(
      PdfLibrary,
      Effect.map(PdfLibrary, (library) => ({
        ...library,
        store: {
          ...library.store,
          change: (change: Parameters<typeof library.store.change>[0]) =>
            failing
              ? Effect.fail(new StateWriteFailed({ file: "library.json" }))
              : library.store.change(change),
        },
      })),
    );
    const said = "PDF couldn't save that an agent is gone";
    const toldPerson = yield* Deferred.make<void>();
    const person = notifying((notification) =>
      notification.title === said ? Deferred.succeed(toldPerson, undefined) : Effect.void,
    );
    const run = yield* running(Layer.merge(flaky, person));
    const id = yield* openedBy(run, "writer");
    const other = yield* openedBy(run, "editor");
    yield* run.comment(id);
    const writer = yield* run.seenOf(id);
    const editor = yield* run.seenOf(other);
    if (!writer || !editor) return expect.unreachable("both have their agent");
    failing = true;
    yield* Queue.offer(run.changes, { agent: writer, gone: true });
    // The person is told it couldn't be saved; meanwhile the writer is refused.
    yield* Deferred.await(toldPerson);
    failing = false;
    const refused = yield* run.q
      .call(pdfService.handOff, { document: id, seen: writer, to: "agent" })
      .pipe(Effect.flip);
    expect(refused.code).toBe("AGENT_GONE");
    expect(run.told()).toEqual([]);
    // The next change the library saves saves it, and the watch still hears.
    yield* run.comment(other);
    yield* run.q.until(pdfService.state, ({ documents }) =>
      documents.some((each) => each.id === id && each.agent?.gone === true),
    );
    yield* Queue.offer(run.changes, { agent: editor, gone: true });
    yield* run.q.until(pdfService.state, ({ documents }) =>
      documents.some((each) => each.id === other && each.agent?.gone === true),
    );
  }),
);

it.effect("a hand-off to an agent other than the one the person saw is refused", () =>
  Effect.gen(function* () {
    const run = yield* running();
    const id = yield* openedBy(run, "writer");
    const seen = yield* run.seenOf(id);
    yield* run.q.ownAgent("editor").call(toolsService.publish, {
      document: id,
      path: yield* run.pdf("revised.pdf", "Revised"),
      note: "Revised",
    });
    yield* run.comment(id);
    const refused = yield* run.q
      .call(pdfService.handOff, { document: id, seen, to: "agent" })
      .pipe(Effect.flip);
    expect(refused.code).toBe("AGENT_CHANGED");
    expect(run.told()).toEqual([]);
    expect((yield* run.documentOf(id))?.handoff).toBeUndefined();
  }),
);

it.effect(
  "another quark's agents, two of one name and one named Matter, are each told their own",
  () =>
    Effect.gen(function* () {
      // PDF beside another quark, in an installation of its own, whose agents call it.
      const q = yield* runQuark({
        folder: fileURLToPath(new URL("./fixtures/other-quark/", import.meta.url)),
        providers: [fileURLToPath(new URL("..", import.meta.url))],
      });
      const agents = [
        { key: "first", name: "Report writer" },
        { key: "second", name: "Report writer" },
        { key: "own", name: "Matter" },
      ] as const;
      const made = new Map<string, string>();
      for (const { key, name } of agents) {
        yield* q.agent.call(Other.open, { key, name, folder: q.dataDir });
        const path = join(q.dataDir, `${key}.pdf`);
        yield* Effect.promise(async () => writeFile(path, await makePdf([[key]])));
        const opened = yield* q.ownAgent(key).call(toolsService.open, { path, follow: false });
        made.set(key, opened.document.id);
      }
      const { documents } = yield* q.read(pdfService.state);
      const agentOf = (key: string) => documents.find((each) => each.id === made.get(key))?.agent;
      expect(agentOf("own")).toMatchObject({
        kind: "quark",
        name: "Matter",
        quark: { id: "pdf-other", title: "Other" },
      });
      expect(agentOf("first")?.id).not.toBe(agentOf("second")?.id);
      for (const key of ["second", "own", "first"]) {
        const id = made.get(key) ?? "";
        yield* q.call(pdfService.comment, {
          document: id,
          version: 1,
          anchor: { kind: "version" },
          body: "Shorter",
        });
        yield* q.call(pdfService.handOff, {
          document: id,
          seen: agentOf(key)?.id ?? null,
          to: "agent",
        });
      }
      expect(q.agents.messages.map(({ text: _, ...to }) => to)).toEqual([
        { kind: "quark", key: "second" },
        { kind: "quark", key: "own" },
        { kind: "quark", key: "first" },
      ]);
    }),
);
