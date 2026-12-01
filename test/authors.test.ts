import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import type { CallAgent } from "@matter/sdk";
import { Call } from "@matter/sdk/backend";
import { startQuark } from "@matter/testing";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { agentLabel } from "../src/callers.js";
import Quark from "../src/index.js";
import { pdfService, toolsService } from "../src/service.js";
import { makePdf, pacedByTest, withoutPalette } from "./fixtures.js";

const callers: readonly { readonly agent: CallAgent | undefined; readonly label: string }[] = [
  { agent: { id: "a", kind: "matter", name: "Matter", access: "asks" }, label: "Matter" },
  {
    agent: {
      id: "b",
      kind: "quark",
      name: "Report reviewer",
      quark: { id: "projects", title: "Projects" },
      access: "asks",
    },
    label: "Report reviewer in Projects",
  },
  {
    agent: { id: "c", kind: "outside", session: "c", name: "Tower client", access: "asks" },
    label: "Tower client outside Matter",
  },
  {
    agent: { id: "d", kind: "outside", session: "d", access: "asks" },
    label: "An agent outside Matter",
  },
  { agent: undefined, label: "An agent" },
];

for (const { agent, label } of callers)
  it.effect(`the caller label is ${label}, including through a quark relay`, () =>
    Effect.gen(function* () {
      const name = yield* agentLabel().pipe(
        Effect.provideService(Call, {
          id: "call",
          caller: { kind: "quark", quark: "relay", title: "Relay" },
          agent,
          ownAgent: undefined,
          attach: () => Effect.void,
        }),
      );
      expect(name).toBe(label);
    }),
  );

const document = Effect.gen(function* () {
  const q = yield* startQuark(Quark, {
    provide: Layer.merge(withoutPalette, pacedByTest().layer),
  });
  const file = join(q.dataDir, "draft.pdf");
  const rebuild = (text: string) =>
    Effect.promise(async () => writeFile(file, await makePdf([[text]], "Report")));
  yield* rebuild("Original");
  const { id } = yield* q.call(pdfService.addFile, { path: file });
  yield* q.call(pdfService.setFollowing, { document: id, following: false });
  return { q, id, rebuild };
});

it.effect("an agent's comment is signed with the caller's name", () =>
  Effect.gen(function* () {
    const { q, id } = yield* document;
    const made = yield* q.agent.call(toolsService.comment, { document: id, body: "Question" });
    expect((yield* q.read(pdfService.state)).comments).toContainEqual(
      expect.objectContaining({ id: made.id, author: "agent", name: "Test client outside Matter" }),
    );
  }),
);

it.effect("an agent's reply is signed with the caller's name", () =>
  Effect.gen(function* () {
    const { q, id } = yield* document;
    const made = yield* q.call(pdfService.comment, {
      document: id,
      version: 1,
      anchor: { kind: "version" },
      body: "Question",
    });
    yield* q.agent.call(toolsService.reply, { comment: made.id, body: "Answer" });
    expect((yield* q.read(pdfService.state)).comments[0]?.replies).toEqual([
      expect.objectContaining({
        author: "agent",
        name: "Test client outside Matter",
        body: "Answer",
      }),
    ]);
  }),
);

it.effect("an agent's published version and its replies have the caller's name", () =>
  Effect.gen(function* () {
    const { q, id, rebuild } = yield* document;
    const made = yield* q.call(pdfService.comment, {
      document: id,
      version: 1,
      anchor: { kind: "version" },
      body: "Question",
    });
    yield* rebuild("Revised");
    yield* q.agent.call(toolsService.publish, {
      document: id,
      note: "Revised",
      replies: [{ comment: made.id, body: "Done" }],
    });
    const state = yield* q.read(pdfService.state);
    expect.soft(state.documents[0]?.versions[1]).toMatchObject({
      author: "agent",
      name: "Test client outside Matter",
    });
    expect(state.comments[0]?.replies).toEqual([
      expect.objectContaining({
        author: "agent",
        name: "Test client outside Matter",
        body: "Done",
      }),
    ]);
    yield* q.restart;
    expect(yield* q.read(pdfService.state)).toEqual(state);
  }),
);

it.effect("a hand-off's pick-up names the caller", () =>
  Effect.gen(function* () {
    const { q, id } = yield* document;
    yield* q.call(pdfService.handOff, { document: id, seen: null, to: "matter" });
    yield* q.agent.call(toolsService.feedback, { document: id, pictures: "none" });
    expect((yield* q.read(pdfService.state)).documents[0]?.handoff).toMatchObject({
      pickedUp: expect.any(String),
      picker: { kind: "outside", name: "Test client" },
    });
  }),
);

it.effect("a version opened by an agent names the caller", () =>
  Effect.gen(function* () {
    const { q } = yield* document;
    const another = join(q.dataDir, "another.pdf");
    yield* Effect.promise(async () => writeFile(another, await makePdf([["Another document"]])));
    const opened = yield* q.agent.call(toolsService.open, { path: another });
    expect(
      (yield* q.read(pdfService.state)).documents.find((each) => each.id === opened.document.id)
        ?.versions[0],
    ).toMatchObject({ author: "agent", name: "Test client outside Matter" });
  }),
);

it.effect("a quark's agent signs its unchanged reply with its name and quark", () =>
  Effect.gen(function* () {
    const { q, id } = yield* document;
    const made = yield* q.call(pdfService.comment, {
      document: id,
      version: 1,
      anchor: { kind: "version" },
      body: "Question",
    });
    yield* q.ownAgent("reviewer").call(toolsService.publish, {
      document: id,
      note: "Checked",
      unchanged: true,
      replies: [{ comment: made.id, body: "All good" }],
    });
    expect((yield* q.read(pdfService.state)).comments[0]?.replies).toEqual([
      expect.objectContaining({ author: "agent", name: "reviewer in quark", body: "All good" }),
    ]);
    expect(q.notified.at(-1)?.title).toBe("reviewer in quark replied about Report");
  }),
);

it.effect("the person's window still writes as the person", () =>
  Effect.gen(function* () {
    const { q, id } = yield* document;
    const made = yield* q.call(pdfService.comment, {
      document: id,
      version: 1,
      anchor: { kind: "version" },
      body: "Question",
    });
    yield* q.call(pdfService.reply, { comment: made.id, body: "More detail" });
    const state = yield* q.read(pdfService.state);
    expect(state.documents[0]?.versions[0]).toMatchObject({ author: "person" });
    expect(state.documents[0]?.versions[0]?.name).toBeUndefined();
    expect(state.comments[0]).toMatchObject({ author: "person" });
    expect(state.comments[0]?.name).toBeUndefined();
    expect(state.comments[0]?.replies).toEqual([
      expect.objectContaining({ author: "person", body: "More detail" }),
    ]);
    expect(state.comments[0]?.replies[0]?.name).toBeUndefined();
  }),
);
