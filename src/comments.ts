// Comments: threads on a version, anchored to text, an area, a page or the
// whole version, with their replies, status and the person's snapshot.
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { Palette } from "@matter/sdk/backend";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import { views } from "../ui/views.js";
import { DOCUMENT_NOT_FOUND, PAGE_OUT_OF_RANGE, QUOTE_NOT_FOUND } from "./errors.js";
import { io } from "./io.js";
import {
  type Actor,
  announce,
  type CommentDraft,
  changeComment,
  changeIfThere,
  commentOf,
  find,
  type LibraryDraft,
  now,
  PdfLibrary,
  shortId,
  versionOf,
} from "./library.js";
import {
  type Anchor,
  type Box,
  type Comment,
  type PdfDocument,
  PNG,
  pageOf,
  snapshotFile,
  type Version,
} from "./model.js";
import { pageRuns } from "./pdf-text.js";
import { findQuote, squeeze, textIn } from "./quotes.js";
import { texts } from "./versions.js";

/** The largest snapshot kept of what the person marked. */
const MAX_SNAPSHOT_BYTES = 4 * 1024 * 1024;

const pageWithin = (version: Readonly<Version>, page: number | undefined) =>
  page === undefined || (page >= 1 && page <= version.pages)
    ? Effect.void
    : Effect.fail(new PAGE_OUT_OF_RANGE({ version: version.n, page, pages: version.pages }));

/** Where an agent's comment goes: the text it quotes (on `page`, or the
 * first page that says it), the page, or the whole version. */
export const anchorFor = Effect.fn(function* (
  document: Readonly<PdfDocument>,
  version: Readonly<Version>,
  where: { readonly page?: number; readonly quote?: string; readonly occurrence?: number },
) {
  const { page, quote } = where;
  yield* pageWithin(version, page);
  if (!quote?.trim())
    return page === undefined ? ({ kind: "version" } as const) : ({ kind: "page", page } as const);
  const library = yield* PdfLibrary;
  const pages = yield* texts(document.id, version.n);
  const pagesWith = (form: (text: string) => string) => {
    const wanted = form(quote);
    return pages.flatMap((each, index) => (form(each.text).includes(wanted) ? [index + 1] : []));
  };
  // A page that has it just as typed comes before one that has it in another form.
  const candidates =
    page !== undefined
      ? [page]
      : new Set([
          ...pagesWith((text) => text.replace(/\s/g, "")),
          ...pagesWith((text) => squeeze(text).toLowerCase()),
        ]);
  const bytes = yield* io(() => readFile(library.path(version.file)));
  for (const candidate of candidates) {
    const runs = yield* pageRuns(bytes, candidate);
    const match = findQuote(runs, quote, where.occurrence ?? 1);
    if (match)
      return {
        kind: "text",
        page: candidate,
        quote: quote.trim().slice(0, 4000),
        boxes: match.boxes,
      } as const;
  }
  return yield* new QUOTE_NOT_FOUND({
    title: document.title,
    version: version.n,
    ...(page === undefined ? {} : { page }),
    quote,
  });
});

/** The page's text inside an area, when it has any: what an agent searches its
 * source for. A page kept as having none, such as a scan's, isn't read again. */
const textUnder = (document: string, version: Readonly<Version>, page: number, box: Box) =>
  Effect.gen(function* () {
    if (!(yield* texts(document, version.n))[page - 1]?.text.trim()) return undefined;
    const library = yield* PdfLibrary;
    const bytes = yield* io(() => readFile(library.path(version.file)));
    return textIn(yield* pageRuns(bytes, page), box) || undefined;
  }).pipe(
    // An area without its text is still the person's comment.
    Effect.catch((failed) =>
      Effect.logWarning("No text for an area", Cause.die(failed.cause)).pipe(Effect.as(undefined)),
    ),
  );

/** Keeps the person's picture of what they marked, when it is a PNG of a size worth keeping. */
const keepSnapshot = Effect.fn(function* (id: string, picture: string | undefined) {
  if (!picture) return false;
  const bytes = Buffer.from(picture, "base64");
  if (bytes.length > MAX_SNAPSHOT_BYTES || !PNG.every((byte, index) => bytes[index] === byte))
    return false;
  const library = yield* PdfLibrary;
  yield* io(() => mkdir(dirname(library.path(snapshotFile(id))), { recursive: true }));
  yield* io(() => writeFile(library.path(snapshotFile(id)), bytes));
  return true;
});

export interface Commenting {
  readonly document: string;
  readonly version?: number;
  readonly anchor: Anchor;
  readonly body: string;
  readonly by: Actor;
  /** The marked part of the page, a base64 PNG. */
  readonly snapshot?: string;
}

export const comment = Effect.fn(function* (input: Commenting) {
  const document = yield* find(input.document);
  const version = yield* versionOf(document, input.version);
  yield* pageWithin(version, pageOf(input.anchor));
  const id = shortId();
  const snapshot = yield* keepSnapshot(id, input.snapshot);
  const areaText =
    input.anchor.kind === "area"
      ? yield* textUnder(document.id, version, input.anchor.page, input.anchor.box)
      : undefined;
  const made: Comment = {
    id,
    document: document.id,
    version: version.n,
    anchor: input.anchor,
    body: input.body.trim(),
    author: input.by.author,
    ...(input.by.name ? { name: input.by.name } : {}),
    at: yield* now,
    status: "open",
    replies: [],
    ...(snapshot ? { snapshot } : {}),
    ...(areaText ? { areaText } : {}),
  };
  const library = yield* PdfLibrary;
  // The draft's arrays are its own.
  const anchor =
    input.anchor.kind === "text"
      ? { ...input.anchor, boxes: [...input.anchor.boxes] }
      : input.anchor;
  // Saved only beside its document: one removed meanwhile takes its picture with it.
  const saved = yield* changeIfThere((draft) => {
    if (!draft.documents.some((each) => each.id === document.id)) return false;
    draft.comments.push({ ...made, anchor, replies: [] });
    return true;
  });
  if (!saved) {
    if (snapshot) yield* io(() => rm(library.path(snapshotFile(id)), { force: true }));
    return yield* new DOCUMENT_NOT_FOUND({ document: input.document });
  }
  if (input.by.author === "agent")
    yield* announce({
      about: document.title,
      title: (title) => `${input.by.name ?? "An agent"} commented on ${title}`,
      body: made.body,
      key: `comment-${document.id}`,
      place: Palette.open(views.review, { id: document.id, version: version.n }),
    });
  return made;
});

/** A reply, a status change, or both to apply to a thread. */
export interface Answer {
  readonly body?: string;
  readonly by?: Actor;
  readonly status?: "open" | "resolved";
}

/** Applies a reply, a status change, or both to `kept` in `draft`; returns
 * the reply's id when a reply is added. */
export function applyAnswer(
  kept: CommentDraft,
  draft: LibraryDraft,
  change: Answer,
  at: string,
): string | undefined {
  let made: string | undefined;
  if (change.body && change.by) {
    made = shortId();
    kept.replies.push({
      id: made,
      author: change.by.author,
      ...(change.by.name ? { name: change.by.name } : {}),
      body: change.body.trim(),
      at,
    });
  }
  if (change.status !== undefined) {
    kept.status = change.status;
    if (change.status === "resolved") {
      const latest = draft.documents.find((each) => each.id === kept.document)?.versions.at(-1);
      kept.resolvedAt = at;
      if (latest) kept.resolvedIn = latest.n;
    } else {
      delete kept.resolvedAt;
      delete kept.resolvedIn;
    }
  }
  return made;
}

/** Replies to a thread, changes its status, or both in one save. */
export const answer = Effect.fn(function* (id: string, change: Answer) {
  const at = yield* now;
  let made: string | undefined;
  yield* changeComment(id, (kept, draft) => {
    made = applyAnswer(kept, draft, change, at);
  });
  return made;
});

export const reply = Effect.fn(function* (id: string, body: string, by: Actor) {
  return yield* answer(id, { body, by });
});

/** Resolves a thread, in the document's latest version, or opens it again. */
export const setStatus = Effect.fn(function* (id: string, status: "open" | "resolved") {
  yield* answer(id, { status });
});

export const deleteComment = Effect.fn(function* (id: string) {
  const thread = yield* commentOf(id);
  const library = yield* PdfLibrary;
  yield* library.store.change((draft) => {
    draft.comments = draft.comments.filter((each) => each.id !== id);
  });
  if (thread.snapshot) yield* io(() => rm(library.path(snapshotFile(id)), { force: true }));
});
