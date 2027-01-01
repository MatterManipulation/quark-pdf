// What agents call: each tool's handler over the library.
import { win32 } from "node:path";
import { QUARK_LIMITS } from "@matter/sdk";
import { callLine, type Describers, implement } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import { agentLabel, caller } from "./callers.js";
import { comment as addComment, reply as addReply, anchorFor, setStatus } from "./comments.js";
import type { Drawing } from "./drawing.js";
import { COMMENT_NOT_FOUND, DOCUMENT_NOT_FOUND, NOTHING_TO_DO, PAGES_NOT_FOUND } from "./errors.js";
import { documentsListed, feedbackOf, handOverNext, heldAs, onOf, summaryOf } from "./feedback.js";
import { findIn } from "./finding.js";
import { pickUp } from "./handoff.js";
import { commentOf, find, PdfLibrary, versionOf } from "./library.js";
import { pageOf, type Version } from "./model.js";
import { outlineOf } from "./outline.js";
import { cutText, jsonBytes, pageFrom } from "./paging.js";
import { look, markedPictures, moreFrom } from "./pictures.js";
import { publish } from "./publish.js";
import { pagesIn } from "./ranges.js";
import { type InputOf, toolsService } from "./service.js";
import { followerOf, open, texts } from "./versions.js";

/** The most an answer's pages or documents take, in UTF-8 bytes as JSON,
 * leaving room under an agent's answer for the rest of it. */
const TEXT_BUDGET = QUARK_LIMITS.agentResultBytes - 5_536;
/** Above this many characters, a read without `pages` answers with the outline. */
const OUTLINE_ABOVE = 8_000;

const documents = Effect.fn(function* ({ from }: InputOf<"documents">) {
  const { store } = yield* PdfLibrary;
  const listed = documentsListed(yield* store.get, {
    ...(from !== undefined ? { from } : {}),
    room: TEXT_BUDGET,
  });
  return listed ?? (yield* new DOCUMENT_NOT_FOUND({ document: from ?? "" }));
});

const openFor = Effect.fn(function* ({ path, title, follow, note }: InputOf<"open">) {
  const { store } = yield* PdfLibrary;
  const by = yield* caller;
  const { document, created, version } = yield* open(path, {
    author: "agent",
    ...by,
    ...(title ? { title } : {}),
    ...(follow !== undefined ? { follow } : {}),
    ...(note ? { note } : {}),
  });
  return {
    created,
    version: version.n,
    document: summaryOf(yield* store.get, document),
    view: { quark: "pdf", view: "review", params: { id: document.id } },
    next: document.handoff
      ? `It is handed to you, so the file is your draft: this is the document as it is. matter_pdf_publish makes your next version.`
      : `Show it to the person: matter_window_open({quark: "pdf", view: "review", params: {id: "${document.id}"}}). ${heldAs(document)} ${handOverNext(document, by.agent)}`,
  };
});

/** A version has none of the pages a range names. */
const noPages = (version: Readonly<Version>, range: string | undefined, pages: number) =>
  new PAGES_NOT_FOUND({ of: `v${version.n}`, range: range ?? "", pages });

const readText = Effect.fn(function* (input: InputOf<"read">) {
  const library = yield* PdfLibrary;
  const document = yield* find(input.document);
  const version = yield* versionOf(document, input.version);
  const pageTexts = yield* texts(document.id, version.n);
  const chars = pageTexts.reduce((sum, page) => sum + page.text.length, 0);
  const named = {
    document: document.id,
    title: document.title,
    version: version.n,
    path: library.path(version.file),
    pageCount: version.pages,
  };
  if (input.find) {
    const among = pagesIn(input.pages ?? `1-${pageTexts.length}`, pageTexts.length);
    if (!among) return yield* noPages(version, input.pages, pageTexts.length);
    const pages = pageTexts.map((page) => page.text);
    return { ...named, ...findIn(pages, among, input.find, TEXT_BUDGET) };
  }
  const about = {
    ...named,
    ...(version.changed ? { changedFromPrevious: version.changed } : {}),
  };
  if (!input.pages && chars > OUTLINE_ABOVE)
    return {
      ...about,
      outline: outlineOf(pageTexts.map((page) => page.text)),
      next: `${chars} characters in all: give pages, such as "2-4", for their text.`,
    };
  const wanted = input.pages
    ? pagesIn(input.pages, pageTexts.length)
    : pageTexts.map((_, index) => index + 1);
  if (!wanted) return yield* noPages(version, input.pages, pageTexts.length);
  // As many whole pages as an answer holds, from the first asked for, which
  // is cut to fit when it alone is too large; then where to go on from.
  const { page: pages, rest } = pageFrom(wanted, 0, {
    most: wanted.length,
    room: TEXT_BUDGET,
    answer: (page) => ({ page, text: pageTexts[page - 1]?.text ?? "" }),
    cut: (page, room) => {
      const whole = pageTexts[page - 1]?.text ?? "";
      const note = (kept: number) =>
        `Cut at a line's end to its first ${kept.toLocaleString("en")} of ${whole.length.toLocaleString("en")} characters, as the whole page is too large to send; the rest is in the PDF at \`path\`.`;
      const text = cutText(whole, room - jsonBytes({ page, text: "", cut: note(whole.length) }));
      return { page, text, cut: note(text.length) };
    },
  });
  const cut = rest === undefined ? undefined : wanted[rest];
  return { ...about, pages, ...(cut !== undefined ? { more: moreFrom(cut) } : {}) };
});

/** A page of the person's feedback. The first picks up their hand-off, once;
 * the pages read on from it flag as new what was made since the pick-up
 * before it. */
const feedback = Effect.fn(function* ({
  document: ref,
  include,
  pictures,
  from,
}: InputOf<"feedback">) {
  const { store } = yield* PdfLibrary;
  const document = yield* find(ref);
  const library = yield* store.get;
  const answer = feedbackOf(library, document, {
    include: include ?? "open",
    ...(from !== undefined ? { from } : {}),
    since: from === undefined ? document.lastPickup : document.priorPickup,
    room: TEXT_BUDGET,
  });
  if (!answer) return yield* new COMMENT_NOT_FOUND({ comment: from ?? "" });
  const waiting = new Set(
    library.comments.filter((comment) => comment.pictureWaiting).map((comment) => comment.id),
  );
  if (from === undefined) yield* pickUp(document.id, yield* caller);
  if (pictures !== "none") yield* markedPictures(answer, pictures ?? "new", waiting);
  return answer;
});

const commentFor = Effect.fn(function* (input: InputOf<"comment">) {
  const { page, quote, occurrence } = input;
  const document = yield* find(input.document);
  const version = yield* versionOf(document, input.version);
  const anchor = yield* anchorFor(document, version, {
    ...(page !== undefined ? { page } : {}),
    ...(quote !== undefined ? { quote } : {}),
    ...(occurrence !== undefined ? { occurrence } : {}),
  });
  const made = yield* addComment({
    document: document.id,
    version: version.n,
    anchor,
    body: input.body,
    by: { author: "agent", name: yield* agentLabel() },
  });
  const landed = pageOf(made.anchor);
  return {
    id: made.id,
    version: made.version,
    ...(landed !== undefined ? { page: landed } : {}),
    on: onOf(made.anchor),
  };
});

const replyFor = Effect.fn(function* ({ comment: id, body, resolve }: InputOf<"reply">) {
  yield* commentOf(id);
  if (!body && resolve === undefined) return yield* new NOTHING_TO_DO();
  const made = body
    ? yield* addReply(id, body, { author: "agent", name: yield* agentLabel() })
    : undefined;
  if (resolve !== undefined) yield* setStatus(id, resolve ? "resolved" : "open");
  const thread = yield* commentOf(id);
  return {
    comment: id,
    ...(made ? { reply: made } : {}),
    status: thread.status,
    replies: thread.replies.length,
  };
});

/** Only stored names and version records: describing never opens the PDF. */
export const toolLines = {
  open: Effect.fn(function* ({ path, title }) {
    const existing = yield* followerOf(path);
    const name = existing?.title ?? title ?? win32.basename(path);
    return name ? callLine`Open ${name} for review` : undefined;
  }),
  feedback: Effect.fn(function* ({ document: ref, from }) {
    const document = yield* find(ref).pipe(
      Effect.catchTag("DOCUMENT_NOT_FOUND", () => Effect.succeed(undefined)),
    );
    if (!document) return;
    const act = from === undefined ? "Pick up" : "Read more";
    return callLine`${act} feedback on ${document.title}`;
  }),
  comment: Effect.fn(function* ({ document: ref, version: n, page, quote }) {
    const document = yield* find(ref).pipe(
      Effect.catchTag("DOCUMENT_NOT_FOUND", () => Effect.succeed(undefined)),
    );
    if (!document) return;
    const version = yield* versionOf(document, n).pipe(
      Effect.catchTag("VERSION_NOT_FOUND", () => Effect.succeed(undefined)),
    );
    if (!version) return;
    // Finding a quote's page requires opening the PDF; it stays unnamed here.
    const place = page === undefined ? "" : `, page ${page}`;
    return quote && page === undefined
      ? callLine`Comment on ${document.title}, version ${version.n} (quoted text)`
      : callLine`Comment on ${document.title}, version ${version.n}${place}`;
  }),
  reply: Effect.fn(function* ({ comment: id, body, resolve }) {
    if (!body && resolve === undefined) return;
    const comment = yield* commentOf(id).pipe(
      Effect.catchTag("COMMENT_NOT_FOUND", () => Effect.succeed(undefined)),
    );
    if (!comment) return;
    const document = yield* find(comment.document);
    const latest = yield* versionOf(document);
    const act = body ? "Answer" : resolve ? "Resolve" : "Reopen";
    const version = comment.version < latest.n ? `, version ${comment.version}` : "";
    const status = body && resolve !== undefined ? (resolve ? "resolve" : "reopen") : undefined;
    return status
      ? callLine`${act} a comment on ${document.title}${version} and ${status} it`
      : callLine`${act} a comment on ${document.title}${version}`;
  }),
  publish: Effect.fn(function* ({ document: ref, unchanged, replies }) {
    const document = yield* find(ref).pipe(
      Effect.catchTag("DOCUMENT_NOT_FOUND", () => Effect.succeed(undefined)),
    );
    if (!document) return;
    const { comments } = yield* (yield* PdfLibrary).store.get;
    const count = new Set(
      replies
        ?.filter((reply) =>
          comments.some(
            (comment) =>
              comment.id === reply.comment &&
              comment.document === document.id &&
              (reply.body || reply.resolve !== false),
          ),
        )
        .map((reply) => reply.comment),
    ).size;
    const answered = `${count} comment${count === 1 ? "" : "s"}`;
    if (unchanged) {
      const answers = `${count} answer${count === 1 ? "" : "s"}`;
      return count
        ? callLine`Hand ${document.title} back with ${answers}`
        : callLine`Hand ${document.title} back, no new version`;
    }
    const latest = yield* versionOf(document).pipe(
      Effect.catchTag("VERSION_NOT_FOUND", () => Effect.succeed(undefined)),
    );
    if (!latest) return;
    // Following may already have saved the draft's bytes as the latest version.
    // Without opening that file, its number cannot be promised in this case.
    const following = latest.author === "file" && !latest.note && !document.handoff;
    const act = following ? "Publish changes to" : "Publish";
    const version = following ? "" : `, version ${latest.n + 1}`;
    return count
      ? callLine`${act} ${document.title}${version} and answer ${answered}`
      : callLine`${act} ${document.title}${version}`;
  }),
} satisfies Describers<typeof toolsService, PdfLibrary>;

/** The tools' handlers, drawing pages through `drawing`. */
export const implementTools = (drawing: Drawing) =>
  implement(
    toolsService,
    {
      documents,
      open: openFor,
      read: readText,
      look: look(drawing),
      feedback,
      comment: commentFor,
      reply: replyFor,
      publish,
    },
    { describe: toolLines },
  );
