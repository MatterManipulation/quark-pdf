// The hand-off: the person's "Hand to agent", until an agent publishes the
// next version or answers that nothing needed changing.
import type { CallAgent } from "@matter/sdk";
import { Agents, Palette, Person } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import { views } from "../ui/views.js";
import { AGENT_CHANGED, AGENT_GONE, DOCUMENT_NOT_FOUND } from "./errors.js";
import { handOffMessage } from "./feedback.js";
import {
  announce,
  changeDocument,
  changeIfThere,
  find,
  type LibraryDraft,
  now,
  PdfLibrary,
} from "./library.js";
import { type Agent, agentName, type PdfDocument } from "./model.js";

/** Whom the person chose (`to`): the document's agent, or Matter's own,
 * while the document's agent is still the one the window showed (`seen`,
 * none for a document with none). Another one, or the agent chosen gone, is
 * refused: nothing else is told in its place. */
const chosen = Effect.fn(function* (
  document: Readonly<PdfDocument>,
  choice: { readonly seen: string | null; readonly to: "agent" | "matter" },
) {
  const agent = document.agent;
  if ((agent?.id ?? null) !== choice.seen) return yield* new AGENT_CHANGED();
  if (choice.to === "matter") return undefined;
  if (!agent) return yield* new AGENT_CHANGED();
  const unsaved = yield* Ref.get((yield* PdfLibrary).goneUnsaved);
  if (agent.gone || unsaved.has(agent.id))
    return yield* new AGENT_GONE({ agent: agentName(agent) });
  return agent;
});

/** Tells `to` in its own conversation, Matter's own agent without one; one
 * gone for good is AGENT_GONE. An agent outside Matter can't be told: it
 * reads the threads if it asks again. Matter reaches an agent by its `id`
 * alone, so how it may work, which PDF doesn't keep, is no part of telling it. */
const tell = (to: Readonly<Agent> | undefined, text: string) => {
  if (!to || to.kind === "matter") return Agents.tell("matter", text);
  if (to.kind === "outside") return Effect.void;
  const agent: CallAgent = { ...to, access: "asks" };
  return Agents.tell(agent, text).pipe(
    Effect.catchIf(
      (refused) => refused.code === "AGENT_GONE",
      () => Effect.fail(new AGENT_GONE({ agent: agentName(to) })),
    ),
  );
};

/** Hands `id` over and tells whom the person chose. The hand-off is saved
 * first, so an agent that reads the feedback as it is told finds it; a
 * message its agent refuses reaches the window, and the hand-off is taken
 * back. One refused as gone for good is heard as gone. */
export const handOff = Effect.fn(function* (
  id: string,
  choice: { readonly seen: string | null; readonly to: "agent" | "matter" },
) {
  const library = yield* PdfLibrary;
  const at = yield* now;
  // In the lane: a version of the followed file being saved lands first, and
  // can't take for answered a hand-off made while it was written; one an
  // agent publishes meanwhile changes whom it goes to, which is refused.
  const agent = yield* library.serial(
    Effect.gen(function* () {
      const agent = yield* chosen(yield* find(id), choice);
      yield* changeDocument(id, (kept) => {
        kept.handoff = { at, ...(agent ? { to: { ...agent } } : {}) };
      });
      return agent;
    }),
  );
  yield* tell(agent, handOffMessage(yield* find(id), (yield* library.store.get).comments)).pipe(
    Effect.tapError((refused) =>
      Effect.andThen(
        agent && refused.code === "AGENT_GONE" ? goneHeard(agent.id) : Effect.void,
        // Removed meanwhile, there is nothing to take back.
        changeDocument(id, (kept) => {
          if (kept.handoff?.at === at) delete kept.handoff;
        }).pipe(Effect.catchTag("DOCUMENT_NOT_FOUND", () => Effect.void)),
      ),
    ),
  );
});

/** Marks agents `ids` gone wherever they are: a document's agent, whom a
 * hand-off went to, and who picked one up. A hand-off stays, for the person
 * to take back. */
const markGone = Effect.fn(function* (ids: ReadonlySet<string>) {
  const library = yield* PdfLibrary;
  const marked = (agent: Readonly<Agent> | undefined) => agent !== undefined && ids.has(agent.id);
  const { documents } = yield* library.store.get;
  const touched = documents.some(
    (each) => marked(each.agent) || marked(each.handoff?.to) || marked(each.handoff?.picker),
  );
  if (!touched) return;
  yield* library.store.change((draft) => {
    for (const kept of draft.documents) {
      if (kept.agent && marked(kept.agent)) kept.agent = { ...kept.agent, gone: true };
      const handoff = kept.handoff;
      if (!handoff) continue;
      kept.handoff = {
        ...handoff,
        ...(handoff.to && marked(handoff.to) ? { to: { ...handoff.to, gone: true } } : {}),
        ...(handoff.picker && marked(handoff.picker)
          ? { picker: { ...handoff.picker, gone: true } }
          : {}),
      };
    }
  });
});

/** Saves every agent heard gone and not saved yet, in one change. One that
 * fails keeps them, refused meanwhile, for the next change the library
 * saves, and the person is told: never a failure that ends the watch. */
const saveGone = Effect.gen(function* () {
  const library = yield* PdfLibrary;
  const ids = yield* Ref.get(library.goneUnsaved);
  if (ids.size === 0) return;
  const saved = yield* markGone(ids).pipe(
    Effect.as(true),
    Effect.catch((failed) =>
      Effect.logWarning("Agents gone for good couldn't be saved as gone").pipe(
        Effect.annotateLogs({ code: failed.code }),
        Effect.andThen(
          Person.notify({
            title: "PDF couldn't save that an agent is gone",
            body: "Its documents still name it. PDF saves it once it can write again.",
            key: "agents-gone",
          }).pipe(
            Effect.catch((refused) =>
              Effect.logWarning("That notification was refused").pipe(
                Effect.annotateLogs({ code: refused.code }),
              ),
            ),
          ),
        ),
        Effect.as(false),
      ),
    ),
  );
  if (saved)
    yield* Ref.update(library.goneUnsaved, (now) => new Set([...now].filter((id) => !ids.has(id))));
});

/** Matter said agent `id` is gone for good. */
const goneHeard = (id: string) =>
  PdfLibrary.use(({ goneUnsaved }) =>
    Effect.andThen(
      Ref.update(goneUnsaved, (now) => new Set([...now, id])),
      saveGone,
    ),
  );

/** Hears the agents that called PDF go for good, as Matter says it in this
 * run, for the run: each document of theirs says so. A change the library
 * saves is the library writable again: one that couldn't be saved is then. */
export const hearGone = Effect.gen(function* () {
  const library = yield* PdfLibrary;
  yield* (yield* Agents).changes.pipe(
    Stream.runForEach((change) => ("gone" in change ? goneHeard(change.agent) : Effect.void)),
    Effect.forkScoped,
  );
  yield* library.store.changes.pipe(
    Stream.runForEach(() => saveGone),
    Effect.forkScoped,
  );
});

/** The person takes the document back before an agent answered. */
export const takeBack = Effect.fn(function* (id: string) {
  yield* find(id);
  yield* changeDocument(id, (kept) => {
    delete kept.handoff;
  });
});

/** An agent answers that nothing needed changing: the hand-off ends with no
 * version, alongside any draft edits (`also`) in the same save. */
export const handBack = Effect.fn(function* (
  id: string,
  by: { readonly name?: string; readonly note: string },
  also?: (draft: LibraryDraft) => void,
) {
  const document = yield* find(id);
  const found = yield* changeIfThere((draft) => {
    const kept = draft.documents.find((each) => each.id === id);
    if (!kept) return false;
    also?.(draft);
    delete kept.handoff;
    return true;
  });
  if (!found) return yield* new DOCUMENT_NOT_FOUND({ document: id });
  yield* announce({
    about: document.title,
    title: (title) => `${by.name ?? "An agent"} replied about ${title}`,
    body: by.note,
    key: `version-${id}`,
    place: Palette.open(views.review, { id }),
  });
});

/** An agent took the feedback: comments made after now are new to agents,
 * and the person sees who picked the hand-off up, as Matter stamped it: the
 * one who holds it now. The pick-up before stays, for the pages the agent
 * reads on to. */
export const pickUp = Effect.fn(function* (
  id: string,
  by: { readonly name: string; readonly agent?: Agent },
) {
  const at = yield* now;
  yield* changeDocument(id, (kept) => {
    if (kept.lastPickup) kept.priorPickup = kept.lastPickup;
    else delete kept.priorPickup;
    kept.lastPickup = at;
    if (kept.handoff && !kept.handoff.pickedUp)
      kept.handoff = {
        ...kept.handoff,
        pickedUp: at,
        ...(by.agent ? { picker: { ...by.agent } } : { pickedUpBy: by.name }),
      };
  });
});
