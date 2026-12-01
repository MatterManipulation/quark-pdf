import { join } from "node:path";
import {
  type Agent,
  agentName,
  type Comment,
  type Library,
  MATTER_AGENT_NAME,
  type PdfDocument,
  pageOf,
  readingOrder,
} from "./model.js";
import { cutText, goOn, jsonBytes, pageFrom } from "./paging.js";
import type { Feedback, Summary, Thread } from "./service.js";

const round = (value: number) => Math.round(value * 1000) / 1000;
/** The most of a version's note a summary repeats: the agent wrote it, the person reads it whole. */
const NOTE_MOST = 200;
const shortNote = (note: string) =>
  note.length > NOTE_MOST ? `${note.slice(0, NOTE_MOST)}…` : note;
const byWhom = (author: Comment["author"], name?: string) =>
  author === "person" ? "person" : (name ?? "agent");

/** What a comment is on, as an agent reads it. */
export const onOf = (anchor: Readonly<Comment["anchor"]>): Thread["on"] =>
  anchor.kind === "version" ? "whole version" : anchor.kind;

/** A thread as an agent reads it: where it is, what it says, and its replies. */
export function threadOf(comment: Readonly<Comment>, since: string | undefined): Thread {
  const { anchor } = comment;
  return {
    id: comment.id,
    version: comment.version,
    ...(pageOf(anchor) !== undefined ? { page: pageOf(anchor) } : {}),
    on: onOf(anchor),
    ...(anchor.kind === "text" ? { quote: anchor.quote } : {}),
    // Fractions of the page, from its top-left corner.
    ...(anchor.kind === "area"
      ? {
          area: {
            x: round(anchor.box.x),
            y: round(anchor.box.y),
            w: round(anchor.box.w),
            h: round(anchor.box.h),
          },
        }
      : {}),
    ...(anchor.kind === "area" && comment.areaText ? { text: comment.areaText } : {}),
    body: comment.body,
    by: byWhom(comment.author, comment.name),
    at: comment.at,
    status: comment.status,
    ...(comment.resolvedIn ? { resolvedIn: comment.resolvedIn } : {}),
    ...(since === undefined || comment.at > since ? { new: true as const } : {}),
    replies: comment.replies.map((reply) => ({
      by: byWhom(reply.author, reply.name),
      body: reply.body,
      at: reply.at,
    })),
  };
}

/** A document as an agent reads it in a list. */
export function summaryOf(library: Readonly<Library>, document: Readonly<PdfDocument>): Summary {
  const latest = document.versions.at(-1);
  const comments = library.comments.filter((comment) => comment.document === document.id);
  return {
    id: document.id,
    title: document.title,
    ...(document.source ? { file: document.source, following: document.following } : {}),
    ...(document.followProblem ? { fileProblem: document.followProblem } : {}),
    versions: document.versions.length,
    ...(latest
      ? {
          latest: {
            version: latest.n,
            path: join(library.root, latest.file),
            pages: latest.pages,
            at: latest.at,
            by: latest.author === "file" ? "file changed" : byWhom(latest.author, latest.name),
            ...(latest.note ? { note: shortNote(latest.note) } : {}),
          },
        }
      : {}),
    openThreads: comments.filter((comment) => comment.status === "open").length,
    handedToAgent: document.handoff
      ? {
          at: document.handoff.at,
          to: document.handoff.to ? agentName(document.handoff.to) : MATTER_AGENT_NAME,
          ...(document.handoff.pickedUp ? { pickedUp: document.handoff.pickedUp } : {}),
        }
      : false,
  };
}

/** The most documents one answer lists: a common library is one answer. */
export const DOCUMENTS_PER_PAGE = 100;
/** The most threads one answer of feedback carries: a common review is one answer. */
export const THREADS_PER_PAGE = 50;

/** The longest of `ids` as a `continueFrom` would carry it, with how many could be `more`. */
const goOnBytes = (ids: readonly string[]) =>
  jsonBytes({
    continueFrom: ids.reduce((a, b) => (b.length > a.length ? b : a), ""),
    more: ids.length,
  });

/** The documents an agent lists, newest first, from the one named `from`:
 * a page whose answer, envelope and all, fits in `room` UTF-8 bytes, and
 * where the next starts. Nothing when `from` names no document. */
export function documentsListed(
  library: Readonly<Library>,
  { from, room }: { readonly from?: string; readonly room: number },
) {
  const all = library.documents;
  const start = from === undefined ? 0 : all.findIndex((document) => document.id === from);
  if (start < 0) return undefined;
  const envelope = jsonBytes({ documents: [] }) + goOnBytes(all.map((document) => document.id));
  const { page, rest } = pageFrom(all, start, {
    most: DOCUMENTS_PER_PAGE,
    room: room - envelope,
    answer: (document) => summaryOf(library, document),
  });
  return { documents: page, ...goOn(all, rest, (document) => document.id) };
}

/** A thread too large to send whole, cut to `room`: its earliest replies
 * left out, then the text under its area cut, as either is needed. */
export function cutThread(thread: Thread, room: number): Thread {
  const fits = (cut: Thread) => jsonBytes(cut) + 1 <= room;
  const note = (left: number, text?: { kept: number; of: number }) =>
    `Too large to send whole: ${[
      ...(left === thread.replies.length && left
        ? [`its ${left} replies are left out`]
        : left
          ? [`its first ${left} of ${thread.replies.length} replies are left out`]
          : []),
      ...(text
        ? [
            `the text under its area is cut to ${text.kept.toLocaleString("en")} of ${text.of.toLocaleString("en")} characters`,
          ]
        : []),
    ].join(", and ")}.`;
  for (let left = 1; left <= thread.replies.length; left++) {
    const cut = { ...thread, replies: thread.replies.slice(left), cut: note(left) };
    if (fits(cut)) return cut;
  }
  const all = thread.replies.length;
  if (thread.text === undefined) return { ...thread, replies: [], cut: note(all) };
  const of = thread.text.length;
  // With the most digits the note can have.
  const bare = { ...thread, replies: [], text: "", cut: note(all, { kept: of, of }) };
  const text = cutText(thread.text, room - jsonBytes(bare) - 1);
  return { ...bare, text, cut: note(all, { kept: text.length, of }) };
}

/** What the person said about a document: a page of its threads in reading
 * order from the one named `from`, those made after `since` flagged new,
 * which of them carry a picture of what the person marked, and where the
 * next page starts; within `room` UTF-8 bytes. Nothing when `from` names
 * none of the document's threads. */
export function feedbackOf(
  library: Readonly<Library>,
  document: Readonly<PdfDocument>,
  {
    include,
    from,
    since,
    room,
  }: {
    readonly include: "open" | "all";
    readonly from?: string;
    readonly since: string | undefined;
    readonly room: number;
  },
): Feedback | undefined {
  const comments = library.comments
    .filter(
      (comment) =>
        comment.document === document.id && (include === "all" || comment.status === "open"),
    )
    .sort(readingOrder);
  // Where the thread named is in reading order, whether or not it is still listed.
  const named = library.comments.find(
    (comment) => comment.id === from && comment.document === document.id,
  );
  if (from !== undefined && !named) return undefined;
  const start = named ? comments.findIndex((comment) => readingOrder(comment, named) >= 0) : 0;
  const head = {
    document: summaryOf(library, document),
    next: nextOf(library, document, comments),
  };
  const candidates = comments.slice(Math.max(start, 0), Math.max(start, 0) + THREADS_PER_PAGE);
  const envelope =
    jsonBytes({ ...head, threads: [], pictures: candidates.map((comment) => comment.id) }) +
    goOnBytes(comments.map((comment) => comment.id));
  const { page, rest } =
    start < 0
      ? { page: [] }
      : pageFrom(comments, start, {
          most: THREADS_PER_PAGE,
          room: room - envelope,
          answer: (comment) => threadOf(comment, since),
          cut: (comment, left) => cutThread(threadOf(comment, since), left),
        });
  const pictured = new Set(comments.filter((comment) => comment.snapshot).map((each) => each.id));
  return {
    document: head.document,
    threads: page,
    pictures: page.filter((thread) => pictured.has(thread.id)).map((thread) => thread.id),
    next: head.next,
    ...goOn(comments, rest, (comment) => comment.id),
  };
}

/** Whose turn an open thread is: the person's, whose word is its last, asks the agent. */
const asksAgent = (comment: Readonly<Comment>) =>
  comment.status === "open" && (comment.replies.at(-1)?.author ?? comment.author) === "person";

/** What the agent does next with the threads it read. */
function nextOf(
  library: Readonly<Library>,
  document: Readonly<PdfDocument>,
  comments: readonly Readonly<Comment>[],
): string {
  if (!comments.some(asksAgent)) {
    if (document.handoff)
      return "No thread asks anything of you, but the person handed it to you. Publish the next version with matter_pdf_publish, or, if nothing needs changing, call it with unchanged: true and a note, which hands it back.";
    return comments.some((comment) => comment.status === "open")
      ? "Your open threads wait for the person: nothing waits on you."
      : "No open threads: nothing waits on you.";
  }
  const latest = document.versions.at(-1);
  const followed = document.following ? document.source : undefined;
  const revise = !followed
    ? `Revise the PDF${latest ? `, from ${join(library.root, latest.file)}` : ""}, then call matter_pdf_publish with its path, which makes the next version`
    : document.handoff
      ? `Revise ${followed}: while it's with you, a rebuild is your draft (matter_pdf_look({path}) shows it), and matter_pdf_publish makes it the next version`
      : `Revise ${followed}: each save of it becomes the next version as it is saved, and matter_pdf_publish adds your note and replies to it`;
  return `${revise}, with a note on what changed and replies [{comment, body}] to the threads you dealt with, which resolves them. A thread that asks for no change gets a reply; if none needs one, publish with unchanged: true and a note instead.`;
}

/** Whom the person's next hand-over of `document` reaches, as an agent that
 * just made or answered it reads it: the document's agent, in its own
 * conversation, or Matter's own when it has none or it is gone. An agent
 * outside Matter can't be told, so it reads the feedback when the person
 * says, and the person may give it to Matter's own agent instead. */
export function handOverNext(document: Readonly<PdfDocument>, by: Readonly<Agent> | undefined) {
  const to = document.agent;
  if (!to) return "When they hand it over, Matter tells its own agent.";
  if (to.gone)
    return `The agent that made its latest version, ${agentName(to)}, is gone: when they hand it over, Matter tells its own agent.`;
  if (to.id === by?.id)
    return to.kind === "outside"
      ? `Matter can't tell an agent outside it when they hand it over: read matter_pdf_feedback({document: "${document.id}"}) when they say they have.`
      : "When they hand it over, Matter tells you here.";
  return to.kind === "outside"
    ? `When they hand it over, it waits for ${agentName(to)}, which made its latest version, or goes to Matter's own agent.`
    : `When they hand it over, Matter tells ${agentName(to)}, the agent that made its latest version.`;
}

/** How an agent shows `document` beside a Code thread, or wherever another
 * quark holds items: its gluon, by its id. */
export const heldAs = (document: Readonly<PdfDocument>) =>
  `It shows beside a Code thread, or wherever items are held, as {quark: "pdf", kind: "document", id: "${document.id}"}.`;

/** What the document's agent is told when the person hands `document` over,
 * in its own conversation, within the 1,000 characters Matter takes. Matter
 * shows the person its first line and folds the rest: the line says what
 * happened in words they can read; the rest is the agent's (which document, how to read the threads, what ends
 * the hand-off: an agent that only read the threads left it with itself). */
export function handOffMessage(
  document: Readonly<PdfDocument>,
  comments: readonly Readonly<Comment>[],
): string {
  const open = comments.filter(
    (comment) => comment.document === document.id && comment.status === "open",
  ).length;
  return [
    `${document.title.slice(0, 200)} was handed over for revision: ${open} open thread${open === 1 ? "" : "s"}.`,
    `Read them with matter_pdf_feedback({document: "${document.id}"}). It is yours until matter_pdf_publish hands it back: a new version, or unchanged: true with a note.`,
  ].join("\n");
}
