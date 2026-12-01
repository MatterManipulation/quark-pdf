// An agent's publish of the followed file: when it makes a version, when it
// takes the one following just made, and when it is no change. Following
// looks only when the test says (Matter's pace stood in for).
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { startQuark } from "@matter/testing";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import Quark from "../src/index.js";
import { pdfService, toolsService } from "../src/service.js";
import { makePdf, pacedByTest, toldAtOnce, withoutPalette } from "./fixtures.js";

/** A document following `draft.pdf`, whose next look runs at `look`. */
const followed = Effect.gen(function* () {
  const checks = pacedByTest();
  const q = yield* startQuark(Quark, {
    provide: Layer.mergeAll(withoutPalette, checks.layer, toldAtOnce),
  });
  const draft = join(q.dataDir, "draft.pdf");
  const rebuild = (line: string) =>
    Effect.promise(async () => writeFile(draft, await makePdf([[line]])));
  yield* rebuild("First");
  const { id } = yield* q.call(pdfService.addFile, { path: draft });
  return { q, id, rebuild, look: checks.now };
});

it.effect("an agent that rebuilt the file, not handed it, takes the version following made", () =>
  Effect.gen(function* () {
    const { q, id, rebuild, look } = yield* followed;
    // The agent rebuilds; following makes v2 before the agent publishes.
    yield* rebuild("Bigger title");
    yield* look;
    const published = yield* q.agent.call(toolsService.publish, {
      document: id,
      note: "Made the title bigger",
    });
    expect(published.version).toBe(2);
    const [document] = (yield* q.read(pdfService.state)).documents;
    expect(document?.versions).toHaveLength(2);
    expect(document?.versions[1]).toMatchObject({
      author: "agent",
      name: "Test client outside Matter",
      note: "Made the title bigger",
    });
  }),
);

it.effect(
  "an agent handed the version following made, that publishes it unbuilt, is told no change",
  () =>
    Effect.gen(function* () {
      const { q, id, rebuild, look } = yield* followed;
      yield* rebuild("Second");
      yield* look;
      // The person comments on v2, from the file, and hands it over.
      const thread = yield* q.call(pdfService.comment, {
        document: id,
        version: 2,
        anchor: { kind: "version" },
        body: "Make the title bigger",
      });
      yield* q.call(pdfService.handOff, { document: id, seen: null, to: "matter" });
      yield* q.agent.call(toolsService.feedback, { document: id });
      // Nothing rebuilt: the followed file is still v2's.
      const refused = yield* q.agent
        .call(toolsService.publish, {
          document: id,
          note: "Made the title bigger",
          replies: [{ comment: thread.id, body: "Done" }],
        })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({ code: "NO_CHANGES", version: 2 });
      const state = yield* q.read(pdfService.state);
      expect(state.documents[0]?.versions[1]).toMatchObject({ author: "file" });
      expect(state.documents[0]?.versions[1]?.note).toBeUndefined();
      expect(state.documents[0]?.handoff).toBeDefined();
      expect(state.comments[0]).toMatchObject({ status: "open", replies: [] });
    }),
);

it.effect(
  "publishing another file turns following off; turned on again, the file is the latest",
  () =>
    Effect.gen(function* () {
      const { q, id, rebuild, look } = yield* followed;
      const elsewhere = join(q.dataDir, "elsewhere.pdf");
      yield* Effect.promise(async () => writeFile(elsewhere, await makePdf([["Built elsewhere"]])));
      const published = yield* q.agent.call(toolsService.publish, {
        document: id,
        path: elsewhere,
        note: "Second",
      });
      expect(published.next).toContain("no longer follows draft.pdf");
      expect((yield* q.read(pdfService.state)).documents[0]?.following).toBe(false);
      // Not followed: a save of the file is no version, after a restart too.
      yield* rebuild("Third");
      yield* look;
      yield* q.restart;
      yield* look;
      expect((yield* q.read(pdfService.state)).documents[0]?.versions).toHaveLength(2);
      // Followed again, the file differs from the latest: it is the next version.
      yield* q.call(pdfService.setFollowing, { document: id, following: true });
      yield* look;
      const [document] = (yield* q.read(pdfService.state)).documents;
      expect(document?.versions.map((each) => each.note ?? each.author)).toEqual([
        "person",
        "Second",
        "file",
      ]);
    }),
);

it.effect("followed again untouched, a file that differs from the latest is the next version", () =>
  Effect.gen(function* () {
    const { q, id, look } = yield* followed;
    const elsewhere = join(q.dataDir, "elsewhere.pdf");
    yield* Effect.promise(async () => writeFile(elsewhere, await makePdf([["Built elsewhere"]])));
    yield* q.agent.call(toolsService.publish, { document: id, path: elsewhere, note: "Second" });
    // The followed file is v1's still, read as it was before the publish.
    yield* q.call(pdfService.setFollowing, { document: id, following: true });
    yield* look;
    const [document] = (yield* q.read(pdfService.state)).documents;
    expect(document?.versions).toHaveLength(3);
    expect(document?.versions[2]?.sha256).toBe(document?.versions[0]?.sha256);
  }),
);

it.effect(
  "opened while handed over, a rebuilt file stays the agent's draft until it publishes",
  () =>
    Effect.gen(function* () {
      const { q, id, rebuild } = yield* followed;
      yield* q.call(pdfService.comment, {
        document: id,
        version: 1,
        anchor: { kind: "version" },
        body: "Shorter",
      });
      yield* q.call(pdfService.handOff, { document: id, seen: null, to: "matter" });
      yield* rebuild("Shorter");
      const opened = yield* q.agent.call(toolsService.open, { path: join(q.dataDir, "draft.pdf") });
      expect(opened).toMatchObject({ created: false, version: 1 });
      expect(opened.next).toContain("matter_pdf_publish");
      const [document] = (yield* q.read(pdfService.state)).documents;
      expect(document?.versions).toHaveLength(1);
      expect(document?.handoff).toBeDefined();
    }),
);

it.effect(
  "feedback says a rebuild is a draft only while handed over, and names unchanged: true",
  () =>
    Effect.gen(function* () {
      const { q, id } = yield* followed;
      yield* q.call(pdfService.comment, {
        document: id,
        version: 1,
        anchor: { kind: "version" },
        body: "Shorter",
      });
      // Asked in the chat, not handed over: a rebuild is a version at once.
      const asked = (yield* q.agent.call(toolsService.feedback, { document: id })).next;
      expect(asked).not.toContain("a rebuild is your draft");
      expect(asked).toContain("becomes the next version as it is saved");
      expect(asked).toContain("unchanged: true");
      yield* q.call(pdfService.handOff, { document: id, seen: null, to: "matter" });
      const handed = (yield* q.agent.call(toolsService.feedback, { document: id })).next;
      expect(handed).toContain("a rebuild is your draft");
      expect(handed).toContain("unchanged: true");
    }),
);

it.effect("the agent's own open question asks nothing of it", () =>
  Effect.gen(function* () {
    const { q, id } = yield* followed;
    yield* q.agent.call(toolsService.comment, { document: id, body: "Keep the logo?" });
    const { next } = yield* q.agent.call(toolsService.feedback, { document: id });
    expect(next).not.toContain("Revise");
    expect(next).toContain("nothing waits on you");
  }),
);

it.effect("a published version's answer opens no window", () =>
  Effect.gen(function* () {
    const { q, id, rebuild } = yield* followed;
    yield* q.call(pdfService.setFollowing, { document: id, following: false });
    yield* rebuild("Second");
    const { next } = yield* q.agent.call(toolsService.publish, { document: id, note: "Second" });
    expect(next).not.toContain("matter_window_open");
    // Not handed over: nothing is handed back.
    expect(next).not.toContain("handed back");
    // Telling the person is never promised: a refused notification doesn't fail the save.
    expect(next).toContain("the person is told if their notifications allow it");
  }),
);
