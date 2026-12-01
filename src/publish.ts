import { basename } from "node:path";
import * as Effect from "effect/Effect";
import { caller } from "./callers.js";
import { reply, setStatus } from "./comments.js";
import { COMMENT_NOT_FOUND, NO_CHANGES, NO_FILE } from "./errors.js";
import { handOverNext, heldAs } from "./feedback.js";
import { readGiven } from "./given.js";
import { handBack } from "./handoff.js";
import { type Actor, commentOf, find, PdfLibrary, versionOf } from "./library.js";
import type { PdfDocument } from "./model.js";
import type { InputOf } from "./service.js";
import { addVersion } from "./versions.js";

type Replies = NonNullable<InputOf<"publish">["replies"]>;

/** Answers each thread replied to as it is now: one the person deleted
 * meanwhile, or another document's, is passed over, not the publish. */
const answerThreads = Effect.fn(function* (
  document: Readonly<PdfDocument>,
  replies: Replies,
  by: Actor,
) {
  const resolved: string[] = [];
  const skipped: string[] = [];
  for (const each of replies) {
    const answered = yield* Effect.gen(function* () {
      if ((yield* commentOf(each.comment)).document !== document.id)
        return yield* new COMMENT_NOT_FOUND({ comment: each.comment });
      if (each.body) yield* reply(each.comment, each.body, by);
      if (each.resolve !== false) yield* setStatus(each.comment, "resolved");
    }).pipe(
      Effect.as(true),
      Effect.catchTag("COMMENT_NOT_FOUND", () => Effect.succeed(false)),
    );
    if (!answered) skipped.push(each.comment);
    else if (each.resolve !== false) resolved.push(each.comment);
  }
  return { resolved, ...(skipped.length ? { skipped } : {}) };
});

export const publish = Effect.fn(function* (input: InputOf<"publish">) {
  const library = yield* PdfLibrary;
  const document = yield* find(input.document);
  const by = { author: "agent" as const, ...(yield* caller), note: input.note };
  const replies = input.replies ?? [];
  if (input.unchanged) {
    const answered = yield* answerThreads(document, replies, by);
    yield* handBack(document.id, by);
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
  const answered = yield* answerThreads(document, replies, by);
  // What was saved, as it is now: a document removed meanwhile is its failure.
  const now = yield* find(document.id);
  const saved = yield* versionOf(now, version.n);
  return {
    version: saved.n,
    path: library.path(saved.file),
    pages: saved.pages,
    ...(saved.changed ? { changedPages: saved.changed } : {}),
    ...answered,
    next: `${document.handoff ? "Saved and handed back to the person, who is told if their notifications allow it." : "Saved, and the person is told if their notifications allow it."}${unfollowed ? ` The document no longer follows ${basename(unfollowed)}, as this version came from another file; the person can turn following on again.` : ""} ${heldAs(now)} ${handOverNext(now, by.agent)}`,
  };
});
