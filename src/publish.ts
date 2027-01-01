import { basename } from "node:path";
import * as Effect from "effect/Effect";
import { caller } from "./callers.js";
import { applyAnswer } from "./comments.js";
import { NO_CHANGES, NO_FILE } from "./errors.js";
import { handOverNext, heldAs } from "./feedback.js";
import { readGiven } from "./given.js";
import { handBack } from "./handoff.js";
import { type Actor, find, type LibraryDraft, now, PdfLibrary, versionOf } from "./library.js";
import type { InputOf } from "./service.js";
import { addVersion } from "./versions.js";

type Replies = NonNullable<InputOf<"publish">["replies"]>;

/** Answers each thread replied to in `draft`: one the person deleted
 * meanwhile, or another document's, is passed over, not the publish. */
function answerInDraft(
  draft: LibraryDraft,
  documentId: string,
  replies: Replies,
  by: Actor,
  at: string,
) {
  const resolved: string[] = [];
  const skipped: string[] = [];
  const byId = new Map(
    draft.comments.filter((each) => each.document === documentId).map((each) => [each.id, each]),
  );
  for (const each of replies) {
    const kept = byId.get(each.comment);
    if (!kept) {
      skipped.push(each.comment);
      continue;
    }
    applyAnswer(
      kept,
      draft,
      {
        ...(each.body ? { body: each.body, by } : {}),
        ...(each.resolve !== false ? { status: "resolved" as const } : {}),
      },
      at,
    );
    if (each.resolve !== false) resolved.push(each.comment);
  }
  return { resolved, ...(skipped.length ? { skipped } : {}) };
}

/** Saves all of a publish's thread answers in one library write. */
const answerThreads = Effect.fn(function* (documentId: string, replies: Replies, by: Actor) {
  if (!replies.length) return { resolved: [] as string[] };
  const { store } = yield* PdfLibrary;
  const at = yield* now;
  let answered: ReturnType<typeof answerInDraft> = { resolved: [] };
  yield* store.change((draft) => {
    answered = answerInDraft(draft, documentId, replies, by, at);
  });
  return answered;
});

export const publish = Effect.fn(function* (input: InputOf<"publish">) {
  const library = yield* PdfLibrary;
  const document = yield* find(input.document);
  const by = { author: "agent" as const, ...(yield* caller), note: input.note };
  const replies = input.replies ?? [];
  if (input.unchanged) {
    const at = yield* now;
    let answered: ReturnType<typeof answerInDraft> = { resolved: [] };
    yield* handBack(document.id, by, (draft) => {
      answered = answerInDraft(draft, document.id, replies, by, at);
    });
    return {
      version: (yield* versionOf(yield* find(document.id))).n,
      unchanged: true as const,
      ...answered,
      next: `Handed back to the person with your note. ${heldAs(document)} ${handOverNext(yield* find(document.id), by.agent)}`,
    };
  }
  const file = input.path ?? document.source;
  if (!file) return yield* new NO_FILE({ title: document.title });
  const bytes = yield* readGiven(file);
  // A version from another file turns following off (`addVersion`).
  const unfollowed = document.following && document.source !== file ? document.source : undefined;
  // The same as the latest is no change, unless following made it a moment
  // ago: then the agent takes it as its own.
  const { kind, version } = yield* addVersion(document.id, bytes, file, by);
  if (kind === "had") return yield* new NO_CHANGES({ file, version: version.n });
  const answered = yield* answerThreads(document.id, replies, by);
  // What was saved, as it is now: a document removed meanwhile is its failure.
  const current = yield* find(document.id);
  const saved = yield* versionOf(current, version.n);
  return {
    version: saved.n,
    path: library.path(saved.file),
    pages: saved.pages,
    ...(saved.changed ? { changedPages: saved.changed } : {}),
    ...answered,
    next: `${document.handoff ? "Saved and handed back to the person, who is told if their notifications allow it." : "Saved, and the person is told if their notifications allow it."}${unfollowed ? ` The document no longer follows ${basename(unfollowed)}, as this version came from another file; the person can turn following on again.` : ""} ${heldAs(current)} ${handOverNext(current, by.agent)}`,
  };
});
