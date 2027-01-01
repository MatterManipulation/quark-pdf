// An agent's publish of the followed file: when it makes a version, when it
// takes the one following just made, and when it is no change. Following
// looks only when the test says (Matter's pace stood in for).
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { startQuark } from "@matter/testing";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import Quark from "../src/index.js";
import type { Library } from "../src/model.js";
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

/** Runs `work` while counting every library commit up to `done`. */
const countSaves = <A, E, R>(
  q: Effect.Success<typeof followed>["q"],
  done: (state: Readonly<Library>) => boolean,
  work: Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    let seen = 0;
    const ready = yield* Deferred.make<void>();
    const watcher = yield* q
      .until(pdfService.state, (state) => {
        seen += 1;
        if (seen === 1) Deferred.doneUnsafe(ready, Exit.void);
        return seen > 1 && done(state);
      })
      .pipe(Effect.forkChild);
    yield* Deferred.await(ready);
    const result = yield* work;
    yield* Fiber.join(watcher);
    return { result, saves: seen - 1 };
  });

it.effect(
  "an unchanged publish answers all threads and ends the hand-off in one save, keeping order and skips",
  () =>
    Effect.gen(function* () {
      const { q, id } = yield* followed;
      const otherFile = join(q.dataDir, "other.pdf");
      yield* Effect.promise(async () => writeFile(otherFile, await makePdf([["Other"]])));
      const { id: otherId } = yield* q.call(pdfService.addFile, { path: otherFile });
      const twice = yield* q.call(pdfService.comment, {
        document: id,
        version: 1,
        anchor: { kind: "version" },
        body: "First thread",
      });
      const stayOpen = yield* q.call(pdfService.comment, {
        document: id,
        version: 1,
        anchor: { kind: "version" },
        body: "Keep open",
      });
      const stayResolved = yield* q.call(pdfService.comment, {
        document: id,
        version: 1,
        anchor: { kind: "version" },
        body: "Already resolved",
      });
      yield* q.call(pdfService.setStatus, { comment: stayResolved.id, status: "resolved" });
      const otherThread = yield* q.call(pdfService.comment, {
        document: otherId,
        version: 1,
        anchor: { kind: "version" },
        body: "Another doc",
      });
      yield* q.call(pdfService.handOff, { document: id, seen: null, to: "matter" });
      const notifiedBefore = q.notified.length;

      const { result, saves } = yield* countSaves(
        q,
        (state) => state.documents.find((each) => each.id === id)?.handoff === undefined,
        q.agent.call(toolsService.publish, {
          document: id,
          unchanged: true,
          note: "Answered without changing the PDF",
          replies: [
            { comment: twice.id, body: "First answer", resolve: false },
            { comment: twice.id, body: "Second answer" },
            { comment: stayOpen.id, body: "Needs your call", resolve: false },
            { comment: stayResolved.id, body: "Noted", resolve: false },
            { comment: "deleted-id", body: "Gone" },
            { comment: otherThread.id, body: "Wrong doc" },
          ],
        }),
      );

      expect(saves).toBe(1);
      expect(result.resolved).toEqual([twice.id]);
      expect(result.skipped).toEqual(["deleted-id", otherThread.id]);
      const state = yield* q.read(pdfService.state);
      expect(state.documents.find((each) => each.id === id)?.handoff).toBeUndefined();
      expect(q.notified).toHaveLength(notifiedBefore + 1);
      const keptTwice = state.comments.find((each) => each.id === twice.id);
      expect(keptTwice?.replies.map((each) => each.body)).toEqual([
        "First answer",
        "Second answer",
      ]);
      expect(keptTwice?.replies[0]?.id).not.toBe(keptTwice?.replies[1]?.id);
      expect(keptTwice?.replies.every((each) => Boolean(each.at))).toBe(true);
      expect(keptTwice).toMatchObject({ status: "resolved", resolvedIn: 1 });
      expect(keptTwice?.resolvedAt).toEqual(expect.any(String));
      const keptOpen = state.comments.find((each) => each.id === stayOpen.id);
      expect(keptOpen).toMatchObject({ status: "open", replies: [{ body: "Needs your call" }] });
      expect(keptOpen?.resolvedAt).toBeUndefined();
      const keptResolved = state.comments.find((each) => each.id === stayResolved.id);
      expect(keptResolved).toMatchObject({
        status: "resolved",
        resolvedIn: 1,
        replies: [{ body: "Noted" }],
      });
      expect(state.comments.find((each) => each.id === otherThread.id)?.replies).toEqual([]);
    }),
);

it.effect(
  "publishing a new version saves its answers in one write, and reply with resolve saves once",
  () =>
    Effect.gen(function* () {
      const { q, id, rebuild } = yield* followed;
      yield* q.call(pdfService.setFollowing, { document: id, following: false });
      const first = yield* q.call(pdfService.comment, {
        document: id,
        version: 1,
        anchor: { kind: "version" },
        body: "One",
      });
      const second = yield* q.call(pdfService.comment, {
        document: id,
        version: 1,
        anchor: { kind: "version" },
        body: "Two",
      });
      const third = yield* q.call(pdfService.comment, {
        document: id,
        version: 1,
        anchor: { kind: "version" },
        body: "Three",
      });
      const replyRun = yield* countSaves(
        q,
        (state) => state.comments.find((each) => each.id === first.id)?.status === "resolved",
        q.agent.call(toolsService.reply, {
          comment: first.id,
          body: "Fixed early",
          resolve: true,
        }),
      );
      expect(replyRun.saves).toBe(1);
      expect(replyRun.result).toMatchObject({
        comment: first.id,
        reply: expect.any(String),
        status: "resolved",
        replies: 1,
      });

      yield* rebuild("Second");
      const pubRun = yield* countSaves(
        q,
        (state) => state.comments.find((each) => each.id === third.id)?.status === "resolved",
        q.agent.call(toolsService.publish, {
          document: id,
          note: "Updated",
          replies: [
            { comment: second.id, body: "Done two" },
            { comment: third.id, body: "Done three" },
          ],
        }),
      );
      // One save for the new version, one for all its answers.
      expect(pubRun.saves).toBe(2);
      expect(pubRun.result.resolved).toEqual([second.id, third.id]);
      const state = yield* q.read(pdfService.state);
      expect(state.comments.find((each) => each.id === second.id)).toMatchObject({
        status: "resolved",
        resolvedIn: 2,
      });
      expect(state.comments.find((each) => each.id === third.id)).toMatchObject({
        status: "resolved",
        resolvedIn: 2,
      });
    }),
);
