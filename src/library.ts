// The library: documents, their versions and comments, kept in `library.json`
// in the data folder, beside each version's file. Its parts change it through
// this service: versions.ts (documents and versions), comments.ts and
// handoff.ts.
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { StateWriteFailed } from "@matter/sdk";
import { type Notification, Person, Quark, type QuarkState, State } from "@matter/sdk/backend";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";
import { COMMENT_NOT_FOUND, DOCUMENT_NOT_FOUND, VERSION_NOT_FOUND } from "./errors.js";
import type { Author, PdfDocument } from "./model.js";
import { pdfService } from "./service.js";

type Store = QuarkState<typeof pdfService.state, StateWriteFailed>;
export type LibraryDraft = Parameters<Parameters<Store["change"]>[0]>[0];
export type DocumentDraft = LibraryDraft["documents"][number];
export type CommentDraft = LibraryDraft["comments"][number];

/** Who did something: the person in the window, or an agent named by Matter. */
export interface Actor {
  readonly author: Author;
  readonly name?: string;
}

export class PdfLibrary extends Context.Service<
  PdfLibrary,
  {
    readonly store: Store;
    /** Where a path relative to the data folder is on disk. */
    readonly path: (relative: string) => string;
    /** Runs `work` in the library's lane, the one owner of a document's
     * existence, its versions and its following mark: what decides is read
     * there and what writes is written there (DESIGN.md). */
    readonly serial: <A, E, R>(work: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
    /** What the last look at each followed file saw, by document: its size,
     * time and inode as read and saved, or that it was gone; none yet since
     * it was followed. An unchanged file is never read again. */
    readonly marks: Ref.Ref<ReadonlyMap<string, string>>;
    /** Agents Matter said are gone for good whose documents couldn't be
     * saved as saying so yet: they are refused meanwhile, and saved as gone
     * once the library can be written again. */
    readonly goneUnsaved: Ref.Ref<ReadonlySet<string>>;
  }
>()("pdf/Library") {
  static readonly layer = Layer.effect(
    PdfLibrary,
    Effect.gen(function* () {
      const { dataDir } = yield* Quark;
      const store = yield* State.stored(pdfService.state, {
        file: "library.json",
        initial: { root: "", documents: [], comments: [], followsChecked: true },
      });
      // Where the versions' files are, as agents read them.
      yield* store.change((draft) => {
        draft.root = dataDir;
      });
      const lane = yield* Semaphore.make(1);
      return {
        store,
        path: (relative) => join(dataDir, relative),
        serial: lane.withPermit,
        marks: yield* Ref.make<ReadonlyMap<string, string>>(new Map()),
        goneUnsaved: yield* Ref.make<ReadonlySet<string>>(new Set()),
      };
    }),
  );
}

/** A document by its id, the file it follows, or its exact title (any case)
 * when only one has it. */
export const find = Effect.fn(function* (ref: string) {
  const { store } = yield* PdfLibrary;
  const { documents } = yield* store.get;
  const wanted = ref.trim().toLowerCase();
  const titled = documents.filter((document) => document.title.toLowerCase() === wanted);
  const found =
    documents.find((document) => document.id === ref) ??
    documents.find((document) => document.source === ref) ??
    (titled.length === 1 ? titled[0] : undefined);
  if (!found) return yield* new DOCUMENT_NOT_FOUND({ document: ref });
  return found;
});

/** Version `n` of `document`, or its latest. */
export const versionOf = Effect.fn(function* (document: Readonly<PdfDocument>, n?: number) {
  const version =
    n === undefined ? document.versions.at(-1) : document.versions.find((each) => each.n === n);
  if (!version)
    return yield* new VERSION_NOT_FOUND({
      title: document.title,
      ...(n === undefined ? {} : { version: n }),
      versions: document.versions.map((each) => each.n),
    });
  return version;
});

export const commentOf = Effect.fn(function* (id: string) {
  const { store } = yield* PdfLibrary;
  const comment = (yield* store.get).comments.find((each) => each.id === id);
  if (!comment) return yield* new COMMENT_NOT_FOUND({ comment: id });
  return comment;
});

/** Changes the library as it is saved now, answering whether `change` found
 * what it was for: when it didn't, it changed nothing. */
export const changeIfThere = (change: (draft: LibraryDraft) => boolean) =>
  PdfLibrary.use(({ store }) =>
    Effect.gen(function* () {
      let there = false;
      yield* store.change((draft) => {
        there = change(draft);
      });
      return there;
    }),
  );

/** Changes document `id` as it is saved now, beside the library it is in; one
 * removed meanwhile is DOCUMENT_NOT_FOUND, with nothing saved. */
export const changeDocument = Effect.fn(function* (
  id: string,
  change: (document: DocumentDraft, draft: LibraryDraft) => void,
) {
  const there = yield* changeIfThere((draft) => {
    const kept = draft.documents.find((each) => each.id === id);
    if (kept) change(kept, draft);
    return kept !== undefined;
  });
  if (!there) return yield* new DOCUMENT_NOT_FOUND({ document: id });
});

/** Changes comment `id` as it is saved now, beside the library it is in; one
 * deleted meanwhile is COMMENT_NOT_FOUND, with nothing saved. */
export const changeComment = Effect.fn(function* (
  id: string,
  change: (comment: CommentDraft, draft: LibraryDraft) => void,
) {
  const there = yield* changeIfThere((draft) => {
    const kept = draft.comments.find((each) => each.id === id);
    if (kept) change(kept, draft);
    return kept !== undefined;
  });
  if (!there) return yield* new COMMENT_NOT_FOUND({ comment: id });
});

/** A new id of PDF's own, for a document, a comment or a reply. */
export const shortId = () => randomUUID().replace(/-/g, "").slice(0, 8);
/** The time now, as the library keeps times. */
export const now = Effect.map(DateTime.now, DateTime.formatIso);

/** The most of a note or a comment a notification carries: the person reads
 * it whole in the window. */
const BODY_IN_NOTIFICATION = 500;

/** The most code points a notification's title has, as Matter takes it. */
const TITLE_IN_NOTIFICATION = 120;

/** A notification about a document: what `title` says of it, by its title `about`. */
export interface Announcement extends Omit<Notification, "title"> {
  readonly about: string;
  readonly title: (about: string) => string;
}

/** What `title` says of `about`, in a notification's title: a long one gives up its end. */
const fitted = ({ about, title }: Pick<Announcement, "about" | "title">) => {
  const room = TITLE_IN_NOTIFICATION - [...title("")].length;
  const points = [...about];
  return title(points.length <= room ? about : `${points.slice(0, room - 1).join("")}…`);
};

/** Tells the person of a change already saved. A refusal (notifications off,
 * or too many) is logged: it never fails the change, which a caller would
 * otherwise repeat. */
export const announce = ({ about, title, body, ...notification }: Announcement) =>
  Person.notify({
    ...notification,
    title: fitted({ about, title }),
    ...(body ? { body: body.slice(0, BODY_IN_NOTIFICATION) } : {}),
  }).pipe(
    Effect.catch((refused) =>
      Effect.logWarning("The saved change's notification was refused").pipe(
        Effect.annotateLogs({ code: refused.code }),
      ),
    ),
  );
