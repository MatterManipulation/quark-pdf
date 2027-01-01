import { defineCommands, defineService } from "@matter/sdk";
import * as Schema from "effect/Schema";
import { views } from "../ui/views.js";
import {
  AGENT_CHANGED,
  AGENT_GONE,
  COMMENT_NOT_FOUND,
  DOCUMENT_NOT_FOUND,
  FILE_NOT_FOUND,
  FILE_UNREADABLE,
  NO_CHANGES,
  NO_DOCUMENT,
  NO_FILE,
  NOT_A_PDF,
  NOTHING_TO_DO,
  PAGE_OUT_OF_RANGE,
  PAGES_NOT_DRAWN,
  PAGES_NOT_FOUND,
  PAGES_UNAVAILABLE,
  PATH_NOT_ABSOLUTE,
  PDF_PROTECTED,
  QUOTE_NOT_FOUND,
  VERSION_NOT_FOUND,
} from "./errors.js";
import { PdfIo } from "./io.js";
import {
  anchorSchema,
  bodySchema,
  boxSchema,
  commentSchema,
  given,
  librarySchema,
  pageNumber,
  READ_PDF_MS,
} from "./model.js";
import { RANGE_MOST } from "./ranges.js";

const document = { document: Schema.String };
const comment = { comment: Schema.String };
const version = pageNumber;
/** What the window reads and does: the same library agents work on. */
export const pdfService = defineService("workspace", {
  state: librarySchema,
  /** Opens the PDF at `path` (picked or dropped) as a document that follows it. */
  addFile: {
    errors: [
      NOT_A_PDF,
      PDF_PROTECTED,
      PATH_NOT_ABSOLUTE,
      FILE_NOT_FOUND,
      FILE_UNREADABLE,
      DOCUMENT_NOT_FOUND,
      PdfIo,
    ],
    input: { path: Schema.String },
    output: Schema.Struct({ id: Schema.String }),
    timeout: READ_PDF_MS,
  },
  remove: { errors: [DOCUMENT_NOT_FOUND, PdfIo], input: document },
  setFollowing: {
    errors: [DOCUMENT_NOT_FOUND],
    input: { ...document, following: Schema.Boolean },
  },
  /** A comment of the person's; `snapshot` is the marked part of the page, a base64 JPEG or PNG. */
  comment: {
    errors: [DOCUMENT_NOT_FOUND, VERSION_NOT_FOUND, PAGE_OUT_OF_RANGE, PdfIo],
    input: {
      ...document,
      version,
      anchor: anchorSchema,
      body: bodySchema,
      snapshot: Schema.optionalKey(Schema.String),
    },
    output: commentSchema,
    timeout: READ_PDF_MS,
  },
  /** Answers with the thread as it is now. */
  reply: {
    errors: [COMMENT_NOT_FOUND],
    input: { ...comment, body: bodySchema },
    output: commentSchema,
  },
  setStatus: {
    errors: [COMMENT_NOT_FOUND],
    input: { ...comment, status: Schema.Literals(["open", "resolved"]) },
  },
  deleteComment: { errors: [COMMENT_NOT_FOUND, PdfIo], input: comment },
  /** Tells whom the person chose, `to`: the document's agent or Matter's
   * own, while the document's agent is still `seen`, the one the window
   * showed (null for none). */
  handOff: {
    errors: [DOCUMENT_NOT_FOUND, AGENT_GONE, AGENT_CHANGED],
    input: {
      ...document,
      seen: Schema.NullOr(Schema.String),
      to: Schema.Literals(["agent", "matter"]),
    },
  },
  takeBack: { errors: [DOCUMENT_NOT_FOUND], input: document },
  /** The person looked at `version`. */
  seen: { errors: [DOCUMENT_NOT_FOUND], input: { ...document, version } },
});
/** Pages an agent asked to see: their file, its length in bytes when it is a
 * version's, which never changes, the pages, and how wide to draw them. */
export const pageDrawingSchema = Schema.Struct({
  id: Schema.String,
  file: Schema.String,
  bytes: Schema.optionalKey(Schema.Finite),
  pages: Schema.Array(Schema.Finite),
  width: Schema.Finite,
});
export type PageDrawing = typeof pageDrawingSchema.Type;
const drawing = { drawing: Schema.String };
/** What Matter's window does for agents: it draws pages, which the quark's
 * process can't, as each drawing waits in `state`. */
export const pagesService = defineService("pages", {
  state: Schema.Struct({ drawings: Schema.Array(pageDrawingSchema) }),
  /** The pages of `drawing`, in its order, each a base64 PNG or JPEG. */
  drawn: {
    input: { ...drawing, images: Schema.Array(Schema.String) },
  },
  failed: { input: { ...drawing, message: Schema.String } },
});

const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const summarySchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  file: Schema.optionalKey(Schema.String),
  following: Schema.optionalKey(Schema.Boolean),
  fileProblem: Schema.optionalKey(Schema.String),
  versions: count,
  latest: Schema.optionalKey(
    Schema.Struct({
      version: pageNumber,
      path: Schema.String,
      pages: count,
      at: Schema.String,
      by: Schema.String,
      note: Schema.optionalKey(Schema.String),
    }),
  ),
  openThreads: count,
  handedToAgent: Schema.Union([
    Schema.Literal(false),
    Schema.Struct({
      at: Schema.String,
      to: Schema.String.annotate({ description: "Whom it was handed to, by name." }),
      pickedUp: Schema.optionalKey(Schema.String),
    }),
  ]),
});
const threadSchema = Schema.Struct({
  id: Schema.String,
  version: pageNumber,
  page: Schema.optionalKey(pageNumber),
  on: Schema.Literals(["text", "area", "page", "whole version"]),
  quote: Schema.optionalKey(Schema.String),
  area: Schema.optionalKey(boxSchema),
  text: Schema.optionalKey(Schema.String),
  body: Schema.String,
  by: Schema.String,
  at: Schema.String,
  status: Schema.Literals(["open", "resolved"]),
  resolvedIn: Schema.optionalKey(pageNumber),
  new: Schema.optionalKey(Schema.Literal(true)),
  replies: Schema.Array(
    Schema.Struct({ by: Schema.String, body: Schema.String, at: Schema.String }),
  ),
  cut: Schema.optionalKey(Schema.String).annotate({
    description: "What was left out of a thread too large to send whole.",
  }),
});
/** Where the next page starts, when an answer of `what` didn't hold them all. */
const goOnFields = (what: string) => ({
  continueFrom: Schema.optionalKey(Schema.String).annotate({
    description: `The first of the ${what} that didn't fit: give it as \`from\` for the next page.`,
  }),
  more: Schema.optionalKey(count).annotate({
    description: `How many ${what} there are from \`continueFrom\` on.`,
  }),
});
export type Summary = typeof summarySchema.Type;
export type Thread = typeof threadSchema.Type;
/** The person's feedback as an agent reads it (`feedbackOf`). */
export const feedbackSchema = Schema.Struct({
  document: summarySchema,
  threads: Schema.Array(threadSchema),
  /** The threads with a picture of what the person marked. */
  pictures: Schema.Array(Schema.String),
  next: Schema.String,
  ...goOnFields("threads"),
});
export type Feedback = typeof feedbackSchema.Type;
const openSchema = Schema.Struct({
  created: Schema.Boolean,
  version: pageNumber,
  document: summarySchema,
  view: Schema.Struct({
    quark: Schema.String,
    view: Schema.String,
    params: Schema.Struct({ id: Schema.String }),
  }),
  next: Schema.String,
});
const readSchema = Schema.Struct({
  document: Schema.String,
  title: Schema.String,
  version: pageNumber,
  path: Schema.String,
  pageCount: count,
  changedFromPrevious: Schema.optionalKey(Schema.Array(pageNumber)),
  outline: Schema.optionalKey(Schema.String).annotate({
    description: "A line a page: its number, then how its text starts.",
  }),
  next: Schema.optionalKey(Schema.String),
  pages: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        page: pageNumber,
        text: Schema.String,
        cut: Schema.optionalKey(Schema.String).annotate({
          description: "Why its text stops short: the page is too large to send whole.",
        }),
      }),
    ),
  ),
  found: Schema.optionalKey(
    Schema.Array(Schema.Struct({ page: pageNumber, passage: Schema.String })),
  ),
  searched: Schema.optionalKey(Schema.String),
  more: Schema.optionalKey(Schema.String),
});
const publishSchema = Schema.Struct({
  version: pageNumber,
  unchanged: Schema.optionalKey(Schema.Literal(true)),
  resolved: Schema.Array(Schema.String),
  skipped: Schema.optionalKey(Schema.Array(Schema.String)).annotate({
    description:
      "Threads replied to that the document no longer has: the person may have deleted them.",
  }),
  path: Schema.optionalKey(Schema.String),
  changedPages: Schema.optionalKey(Schema.Array(pageNumber)),
  pages: Schema.optionalKey(count),
  next: Schema.String,
});

/** Where an agent's new comment landed. */
const placedSchema = Schema.Struct({
  id: Schema.String,
  version: pageNumber,
  page: Schema.optionalKey(pageNumber),
  on: threadSchema.fields.on,
});
/** What an agent's reply did to its thread. */
const repliedSchema = Schema.Struct({
  comment: Schema.String,
  reply: Schema.optionalKey(Schema.String).annotate({ description: "Your reply's id." }),
  status: threadSchema.fields.status,
  replies: count.annotate({ description: "How many replies the thread has now." }),
});
/** Which item a page goes on from: the answer before's `continueFrom`. */
const from = Schema.optionalKey(Schema.String).annotate({
  description: "An answer's `continueFrom`, for its next page.",
});

const documentRef = Schema.String.check(Schema.isMinCodePoints(1)).annotate({
  description: "Its id, file path, or unique title.",
});
const versionRef = Schema.optionalKey(
  pageNumber.annotate({ description: "A version's number; the latest unless given." }),
);
/** A range of pages an agent writes, such as "1-3, 6". */
const range = Schema.String.check(Schema.isMaxCodePoints(RANGE_MOST));
export const LOOK_MOST_PAGES = 4;
export const LOOK_WIDTH = 800;
export const toolsService = defineService("tools", {
  documents: {
    input: { from },
    output: Schema.Struct({
      documents: Schema.Array(summarySchema),
      ...goOnFields("documents"),
    }),
    errors: [DOCUMENT_NOT_FOUND],
    tool: {
      title: "List the PDFs",
      description:
        "Lists the PDFs the person works on here, newest first, each with its latest version, its open threads and whether it is handed to an agent. Start here.",
      read: true,
    },
  },
  open: {
    input: {
      path: Schema.String.check(Schema.isMinCodePoints(1)).annotate({
        description:
          "The PDF's absolute path. A document of that file opens as it is, with its next version if the file changed, unless an agent has it.",
      }),
      title: Schema.optionalKey(
        given(200, { description: "Its title; the PDF's own, or the file's name, otherwise." }),
      ),
      follow: Schema.optionalKey(Schema.Boolean).annotate({
        description:
          "For a new document: whether each save of the file becomes a version; true unless false. An existing one keeps its own.",
      }),
      note: Schema.optionalKey(
        given(4000, { empty: true, description: "What this version is, for the person." }),
      ),
    },
    output: openSchema,
    errors: [
      NOT_A_PDF,
      PDF_PROTECTED,
      PATH_NOT_ABSOLUTE,
      FILE_NOT_FOUND,
      FILE_UNREADABLE,
      DOCUMENT_NOT_FOUND,
      PdfIo,
    ],
    timeout: READ_PDF_MS,
    tool: {
      title: "Open a PDF for review",
      describes: true,
      description:
        "Opens a PDF for the person to review, as a document that follows its file: each save of it as a whole PDF that differs becomes the next version. Answers with the document.",
    },
  },
  read: {
    input: {
      document: documentRef,
      version: versionRef,
      pages: Schema.optionalKey(range).annotate({
        description: 'Such as "1-3, 6".',
      }),
      find: Schema.optionalKey(Schema.String.check(Schema.isMaxCodePoints(200))).annotate({
        description:
          "Finds pages with all these words, even inside others. Never for a quote to comment on: matter_pdf_comment finds it.",
      }),
    },
    output: readSchema,
    errors: [DOCUMENT_NOT_FOUND, VERSION_NOT_FOUND, PAGES_NOT_FOUND, PdfIo],
    timeout: READ_PDF_MS,
    tool: {
      title: "Read a version's text",
      description:
        "A version's text, and its PDF's path. Without `pages` or `find`, a long document answers with an outline.",
      read: true,
    },
  },
  look: {
    input: {
      document: Schema.optionalKey(documentRef),
      version: versionRef,
      pages: Schema.optionalKey(range).annotate({
        description: `A range of pages, such as "2-3"; at most ${LOOK_MOST_PAGES}, the first page unless given.`,
      }),
      width: Schema.optionalKey(
        Schema.Int.check(Schema.isGreaterThanOrEqualTo(400)).check(
          Schema.isLessThanOrEqualTo(1600),
        ),
      ).annotate({
        description: `How many pixels wide to draw each page; ${LOOK_WIDTH} unless given.`,
      }),
      path: Schema.optionalKey(Schema.String.check(Schema.isMinCodePoints(1))).annotate({
        description: "A PDF instead, such as a draft you built.",
      }),
    },
    /** What follows, and what was left for another call. */
    output: Schema.String,
    errors: [
      DOCUMENT_NOT_FOUND,
      VERSION_NOT_FOUND,
      NO_DOCUMENT,
      FILE_NOT_FOUND,
      FILE_UNREADABLE,
      NOT_A_PDF,
      PDF_PROTECTED,
      PAGES_NOT_FOUND,
      PAGES_NOT_DRAWN,
      PAGES_UNAVAILABLE,
    ],
    timeout: READ_PDF_MS,
    tool: {
      title: "Look at pages",
      description:
        "Draws pages of a version, or of a PDF at `path`, as images the way the person sees them: for what text can't tell you, such as layout, colour, type, figures and how a page reads.",
      read: true,
    },
  },
  feedback: {
    input: {
      document: documentRef,
      include: Schema.optionalKey(Schema.Literals(["open", "all"])).annotate({
        description: 'Its open threads (unless given), or "all".',
      }),
      pictures: Schema.optionalKey(Schema.Literals(["new", "all", "none"])).annotate({
        description:
          'Pictures of what was marked, as many as one answer holds: new threads\' (unless given; one already sent comes only when asked), "all" or "none".',
      }),
      from,
    },
    output: feedbackSchema,
    errors: [DOCUMENT_NOT_FOUND, COMMENT_NOT_FOUND],
    tool: {
      title: "Read the person's feedback",
      describes: true,
      description:
        "Reads what the person said about a document: its threads in reading order, each with what it quotes or marks and its replies, then pictures of what they marked. Reading it picks up their hand-off, which matter_pdf_publish ends.",
    },
  },
  comment: {
    input: {
      document: documentRef,
      version: versionRef,
      page: Schema.optionalKey(pageNumber),
      quote: Schema.optionalKey(Schema.String.check(Schema.isMaxCodePoints(4000))).annotate({
        description: "A few words exactly as the page has them; the page is found when not given.",
      }),
      occurrence: Schema.optionalKey(pageNumber).annotate({
        description: "Which of several matches on its page; the first otherwise.",
      }),
      body: bodySchema,
    },
    output: placedSchema,
    errors: [DOCUMENT_NOT_FOUND, VERSION_NOT_FOUND, PAGE_OUT_OF_RANGE, QUOTE_NOT_FOUND, PdfIo],
    timeout: READ_PDF_MS,
    tool: {
      title: "Comment for the person",
      describes: true,
      description:
        "Leaves the person a comment on quoted text, which is highlighted where it is, on a page, or on a whole version. For a question, or to point at what you changed.",
    },
  },
  reply: {
    input: {
      comment: Schema.String.check(Schema.isMinCodePoints(1)).annotate({
        description: "The thread's id, from matter_pdf_feedback.",
      }),
      body: Schema.optionalKey(bodySchema),
      resolve: Schema.optionalKey(Schema.Boolean).annotate({
        description: "True resolves the thread, false opens it again.",
      }),
    },
    output: repliedSchema,
    errors: [COMMENT_NOT_FOUND, NOTHING_TO_DO],
    tool: {
      title: "Reply in a thread",
      describes: true,
      description:
        "Replies in a thread, or resolves it or opens it again. To answer threads as you publish a version, give them to matter_pdf_publish instead.",
    },
  },
  publish: {
    input: {
      document: documentRef,
      path: Schema.optionalKey(Schema.String.check(Schema.isMinCodePoints(1))).annotate({
        description: "The new PDF's absolute path; the followed file otherwise, rebuilt first.",
      }),
      note: given(4000, { description: "What changed in this version, for the person." }),
      replies: Schema.optionalKey(
        Schema.Array(
          Schema.Struct({
            comment: Schema.String.check(Schema.isMinCodePoints(1)),
            body: Schema.optionalKey(bodySchema),
            resolve: Schema.optionalKey(Schema.Boolean),
          }),
        )
          .check(Schema.isMaxLength(200))
          .annotate({ description: "Answers to threads, each resolved unless resolve is false." }),
      ),
      unchanged: Schema.optionalKey(Schema.Boolean).annotate({
        description:
          "True when nothing needed changing: answers and ends the hand-off, no version.",
      }),
    },
    output: publishSchema,
    errors: [
      DOCUMENT_NOT_FOUND,
      VERSION_NOT_FOUND,
      NO_FILE,
      FILE_NOT_FOUND,
      FILE_UNREADABLE,
      NOT_A_PDF,
      PDF_PROTECTED,
      NO_CHANGES,
      PdfIo,
    ],
    timeout: READ_PDF_MS,
    tool: {
      title: "Publish the next version",
      describes: true,
      description:
        "Publishes the next version of a document, answers its threads, ends the hand-off and tells the person what changed.",
    },
  },
});

/** What a tool takes, as its handler reads it. */
export type InputOf<Tool extends keyof typeof toolsService> = (typeof toolsService)[Tool] extends {
  readonly input: { readonly Type: infer I };
}
  ? I
  : never;

export const commands = defineCommands({
  open: {
    title: "Open a PDF…",
    keys: [],
    inFields: true,
    open: { view: views.library, params: { choose: true } },
  },
});
