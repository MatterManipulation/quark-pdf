// Documents and their versions: opening a PDF, each new version of it (an
// agent's publish, or the followed file changing), and the document's own
// settings. Every new version is made by `makeVersion`, in the library's lane.
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join } from "node:path";
import { Palette } from "@matter/sdk/backend";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { views } from "../ui/views.js";
import { changedPages } from "./diff.js";
import { NOT_A_PDF, PATH_NOT_ABSOLUTE } from "./errors.js";
import { readGiven, statGiven } from "./given.js";
import { io } from "./io.js";
import { announce, changeDocument, find, now, PdfLibrary, shortId } from "./library.js";
import {
  type Agent,
  type PdfDocument,
  snapshotFile,
  textFile,
  type Version,
  versionFile,
} from "./model.js";
import { looksComplete, type PageText, readPdf, unread } from "./pdf-text.js";

/** Page-text cache, format 2; a miss or undecodable file is rebuilt from its PDF. */
const keptTexts = Schema.fromJsonString(
  Schema.Struct({
    format: Schema.Literal(2),
    pages: Schema.Array(
      Schema.Struct({ text: Schema.String, width: Schema.Finite, height: Schema.Finite }),
    ),
  }),
);
/** Who made a version, and what they said of it: an agent's becomes the
 * document's agent, whom a hand-off tells. */
export interface Making {
  readonly author: Version["author"];
  readonly name?: string;
  readonly note?: string;
  readonly agent?: Agent;
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
/** A file as last read: one written over, or replaced by another (its inode), reads anew. */
const markOf = (found: { size: number; mtimeMs: number; ino: number }) =>
  `${found.size}:${found.mtimeMs}:${found.ino}`;

const keepTexts = Effect.fn(function* (document: string, n: number, pages: readonly PageText[]) {
  const library = yield* PdfLibrary;
  const text = yield* Schema.encodeEffect(keptTexts)({ format: 2, pages }).pipe(Effect.orDie);
  yield* io(() => writeFile(library.path(textFile(document, n)), text));
});

/** Each page's text of a version, as kept beside its file. The kept text
 * is a cache: one that is missing or can't be read is read again from the
 * version's own PDF, and kept again if it can be. */
export const texts = Effect.fn(function* (document: string, n: number) {
  const library = yield* PdfLibrary;
  const kept = yield* Effect.promise(() =>
    readFile(library.path(textFile(document, n)), "utf8").catch(() => undefined),
  );
  const decoded =
    kept === undefined
      ? undefined
      : Schema.decodeUnknownOption(keptTexts, { onExcessProperty: "error" })(kept);
  if (decoded?._tag === "Some") return decoded.value.pages;
  const bytes = yield* io(() => readFile(library.path(versionFile(document, n))));
  const { pages } = yield* readPdf(bytes);
  yield* keepTexts(document, n, pages).pipe(
    Effect.catch((failed) =>
      Effect.logWarning("A version's text couldn't be kept", Cause.die(failed.cause)),
    ),
  );
  return pages;
});

/** What a look found where a followed file was: nothing. Not the same as
 * nothing seen, which is a file not looked at yet since it was followed. */
const MISSING = "missing";

/** Reads a PDF the way every version is read, refusing what isn't one. */
const readVersion = Effect.fn(function* (bytes: Uint8Array, from: string) {
  if (!looksComplete(bytes)) return yield* new NOT_A_PDF({ file: from });
  return yield* readPdf(bytes).pipe(Effect.mapError((failed) => unread(failed, from)));
});

/** What a new version of `bytes` needs, for `document` as the lane has it:
 * a document's first, its pages; bytes that are the latest already, nothing;
 * a next version, its pages and the latest's page texts it is compared with
 * (read again from the latest's file if they were never kept). Read in the
 * lane: a long PDF makes the library's other changes wait while it is read. */
type Read = { readonly pages: readonly PageText[]; readonly title?: string };
type Ready =
  | { readonly kind: "first"; readonly read: Read }
  | { readonly kind: "latest"; readonly latest: Version }
  | {
      readonly kind: "next";
      readonly latest: Version;
      readonly read: Read;
      readonly before: readonly PageText[];
    };
const readFor = Effect.fn(function* (
  document: Readonly<PdfDocument> | undefined,
  bytes: Uint8Array,
  from: string,
) {
  const latest = document?.versions.at(-1);
  if (!document || !latest)
    return { kind: "first", read: yield* readVersion(bytes, from) } as Ready;
  if (latest.sha256 === sha256(bytes)) return { kind: "latest", latest } as Ready;
  return {
    kind: "next",
    latest,
    read: yield* readVersion(bytes, from),
    before: yield* texts(document.id, latest.n),
  } as Ready;
});

/** What making a version came to: a new version (`created`); bytes that were
 * the latest already, which an agent took as its own (`taken`) when following
 * had made that version a moment before; or a version that has them (`had`). */
export interface Made {
  readonly kind: "created" | "taken" | "had";
  readonly version: Version;
}

/** Makes `bytes` the next version of `document`, unless they are its latest
 * already, from what was prepared for the document as the lane has it. Runs
 * in the library's lane. */
const makeVersion = Effect.fn(function* (
  document: Readonly<PdfDocument>,
  bytes: Uint8Array,
  from: string,
  by: Making,
  ready: Ready,
) {
  if (ready.kind === "latest") return yield* sameAsLatest(document, ready.latest, by);
  const { pages } = ready.read;
  const changed =
    ready.kind === "next"
      ? changedPages(
          ready.before.map((page) => page.text),
          pages.map((page) => page.text),
        )
      : undefined;
  const n = ready.kind === "next" ? ready.latest.n + 1 : 1;
  const version: Version = {
    n,
    file: versionFile(document.id, n),
    at: yield* now,
    author: by.author,
    ...(by.name ? { name: by.name } : {}),
    ...(by.note ? { note: by.note } : {}),
    pages: pages.length,
    bytes: bytes.length,
    sha256: sha256(bytes),
    ...(changed ? { changed } : {}),
  };
  yield* saveVersion(document.id, version, bytes, pages, from, by.agent);
  yield* Effect.logInfo(`New version ${version.n}`).pipe(
    Effect.annotateLogs({ document: document.id, author: by.author }),
  );
  return { kind: "created", version } satisfies Made;
});

/** Bytes that are `latest` already. An agent's, where following made that
 * version a moment before and no one has said what it is, takes it as the
 * agent's own, with its name and note: in the lane, so two never both do.
 * Not while the document is handed over: following made that version before
 * the hand-off, and the person handed it over to have it changed. */
const sameAsLatest = Effect.fn(function* (
  document: Readonly<PdfDocument>,
  latest: Version,
  by: Making,
) {
  if (by.author !== "agent" || latest.author !== "file" || latest.note || document.handoff)
    return { kind: "had", version: latest } satisfies Made;
  const id = document.id;
  const said = { ...(by.name ? { name: by.name } : {}), ...(by.note ? { note: by.note } : {}) };
  yield* changeDocument(id, (kept) => {
    const version = kept.versions.find((each) => each.n === latest.n);
    if (version) Object.assign(version, { author: by.author, ...said });
    if (by.agent) kept.agent = { ...by.agent };
  });
  return { kind: "taken", version: { ...latest, author: by.author, ...said } } satisfies Made;
});

/** Writes a version's file and text and saves its record, as one change:
 * once its first byte is written, an interruption waits for its record, so
 * a cancelled caller's version is saved whole or not begun. A version `from`
 * another file than the one followed turns following off in that change: a
 * followed document's latest version is its file. An agent's version
 * makes it the document's agent. */
const saveVersion = (
  id: string,
  version: Version,
  bytes: Uint8Array,
  pages: readonly PageText[],
  from: string,
  agent: Agent | undefined,
) =>
  PdfLibrary.use((library) =>
    Effect.gen(function* () {
      yield* io(() => mkdir(dirname(library.path(version.file)), { recursive: true }));
      yield* io(() => writeFile(library.path(version.file), bytes));
      yield* keepTexts(id, version.n, pages);
      yield* changeDocument(id, (kept) => {
        kept.versions.push({
          ...version,
          ...(version.changed ? { changed: [...version.changed] } : {}),
        });
        // A new version answers the hand-off, and is the person's to look at.
        delete kept.handoff;
        delete kept.followProblem;
        if (kept.source !== from) kept.following = false;
        if (version.author === "person") kept.seen = version.n;
        if (agent) kept.agent = { ...agent };
      });
    }).pipe(Effect.uninterruptible),
  );

/** Makes `bytes` the next version of document `id`, unless they are its
 * latest already, and tells the person of one an agent or the file made. */
export const addVersion = Effect.fn(function* (
  id: string,
  bytes: Uint8Array,
  from: string,
  by: Making,
) {
  const library = yield* PdfLibrary;
  const { document, made } = yield* library.serial(
    Effect.gen(function* () {
      const document = yield* find(id);
      const ready = yield* readFor(document, bytes, from);
      return { document, made: yield* makeVersion(document, bytes, from, by, ready) };
    }),
  );
  yield* announceMade(document, made, by);
  return made;
});

/** Tells the person of a version an agent or the followed file made, or one an agent took. */
const announceMade = (document: Readonly<PdfDocument>, made: Made, by: Making) =>
  made.kind === "had" || by.author === "person"
    ? Effect.void
    : announce({
        about: document.title,
        title: (title) =>
          made.version.n === 1
            ? `${title} is ready to review`
            : `${title} v${made.version.n} is ready`,
        ...(by.note ? { body: by.note } : {}),
        key: `version-${document.id}`,
        place: Palette.open(views.review, { id: document.id }),
      });

/** What `open` makes of a file: a title and whether to follow it, for a new document. */
export interface Opening extends Making {
  readonly title?: string;
  readonly follow?: boolean;
}

/** The document that follows the file at `path`, if one does. */
export const followerOf = (path: string) =>
  PdfLibrary.use(({ store }) =>
    Effect.map(store.get, ({ documents }) => documents.find((each) => each.source === path)),
  );

/** Makes a document, with no version yet, that follows the file at `path`. */
const newDocument = Effect.fn(function* (
  path: string,
  by: Opening,
  found: { size: number; mtimeMs: number; ino: number },
  title: string | undefined,
) {
  const library = yield* PdfLibrary;
  const id = shortId();
  // Read already: following mustn't make it a version of its own first.
  yield* Ref.update(library.marks, (marks) => new Map(marks).set(id, markOf(found)));
  const at = yield* now;
  yield* library.store.change((draft) => {
    draft.documents.unshift({
      id,
      title: (by.title?.trim() || title || basename(path, extname(path))).slice(0, 200),
      source: path,
      following: by.follow ?? true,
      at,
      versions: [],
      seen: 0,
    });
  });
  return yield* find(id);
});

/** Opens the PDF at `path`: the document that follows it already (with its
 * next version, if the file changed), or a new one. Looking for that
 * document and making one are one step in the lane, so two opens of one new
 * file make one document. */
export const open = Effect.fn(function* (path: string, by: Opening) {
  if (!isAbsolute(path)) return yield* new PATH_NOT_ABSOLUTE({ path });
  const library = yield* PdfLibrary;
  // Its size and time before reading it: following picks up any change after.
  const found = yield* statGiven(path);
  const bytes = yield* readGiven(path);
  const { document, created, made } = yield* library.serial(
    Effect.gen(function* () {
      const existing = yield* followerOf(path);
      // While an agent has it, only its publish makes a version: the file is its draft.
      const latest = existing?.versions.at(-1);
      if (existing?.handoff && latest)
        return {
          document: existing,
          created: false,
          made: { kind: "had", version: latest } as Made,
        };
      const ready = yield* readFor(existing, bytes, path);
      if (existing)
        return {
          document: existing,
          created: false,
          made: yield* makeVersion(existing, bytes, path, by, ready),
        };
      // A document is made with its first version or not at all, an open
      // cancelled between the two included.
      return yield* Effect.acquireUseRelease(
        newDocument(path, by, found, ready.kind === "latest" ? undefined : ready.read.title),
        (document) =>
          Effect.map(makeVersion(document, bytes, path, by, ready), (made) => ({
            document,
            created: true,
            made,
          })),
        (document, exit) => (Exit.isSuccess(exit) ? Effect.void : discard(document.id)),
      );
    }),
  );
  yield* announceMade(document, made, by);
  return { document: yield* find(document.id), created, version: made.version };
});

const forget = (id: string) =>
  PdfLibrary.use(({ marks }) =>
    Ref.update(marks, (known) => {
      const left = new Map(known);
      left.delete(id);
      return left;
    }),
  );

/** Takes back a document whose first version couldn't be saved: its record,
 * its mark and whatever of its files was written. */
const discard = (id: string) =>
  PdfLibrary.use((library) =>
    Effect.gen(function* () {
      yield* forget(id);
      yield* library.store.change((draft) => {
        draft.documents = draft.documents.filter((each) => each.id !== id);
      });
      yield* io(() => rm(library.path(join("documents", id)), { recursive: true, force: true }));
    }).pipe(
      Effect.catch((failed) =>
        Effect.logWarning("A document that couldn't be opened wasn't taken back", failed),
      ),
    ),
  );

/** Shows why the followed file can't be read now, or that it can again. */
const setProblem = Effect.fn(function* (id: string, problem?: string) {
  if ((yield* find(id)).followProblem === problem) return;
  yield* changeDocument(id, (kept) => {
    if (problem === undefined) delete kept.followProblem;
    else kept.followProblem = problem;
  });
});

/** Whether `document` follows `source` now, and isn't with an agent: while
 * it is, a rebuild is the agent's draft, and the version is what it publishes. */
const follows = (document: Readonly<PdfDocument>, source: string) =>
  document.following && document.source === source && !document.handoff;

/** The followed file of document `id` as a look saw it. In the lane. */
const setMark = (id: string, seen: string) =>
  PdfLibrary.use(({ marks }) => Ref.update(marks, (now) => new Map(now).set(id, seen)));

/** Runs `then` in the lane while document `id` still follows `source` and no
 * agent has it: what a look found is written only then. */
const whileFollowed = <A, E, R>(
  id: string,
  source: string,
  then: (document: Readonly<PdfDocument>) => Effect.Effect<A, E, R>,
) =>
  Effect.flatMap(find(id), (document) =>
    follows(document, source) ? then(document) : Effect.succeed(undefined),
  );

/** Writes a look's problem, in the lane, while the file is still followed. */
const lookProblem = (id: string, source: string, problem: string, mark?: string) =>
  PdfLibrary.use((library) =>
    Effect.asVoid(
      library.serial(
        whileFollowed(id, source, () =>
          Effect.andThen(mark ? setMark(id, mark) : Effect.void, setProblem(id, problem)),
        ),
      ),
    ),
  );

/** Looks at one followed file: a change into a whole PDF is its next
 * version. Its size, time and inode are marked once read and saved, so a
 * read that failed is tried again at the next look. */
const lookAt = Effect.fn(function* (id: string, source: string) {
  const library = yield* PdfLibrary;
  // Not there, or there and out of reach: each says so (`statGiven`).
  const found = yield* statGiven(source).pipe(
    Effect.catchTag("FILE_NOT_FOUND", () => Effect.succeed(undefined)),
  );
  if (!found) return yield* lookProblem(id, source, "Its file isn't there any more.", MISSING);
  const mark = markOf(found);
  if ((yield* Ref.get(library.marks)).get(id) === mark) return;
  const bytes = yield* io(() => readFile(source));
  // Mid-write: read again at its next change.
  if (!looksComplete(bytes))
    return yield* lookProblem(id, source, "Its file isn't a whole PDF yet.");
  // Whether it may become a version is decided in the lane, on the document as it is then.
  const followed = yield* library.serial(
    whileFollowed(id, source, (document) =>
      Effect.gen(function* () {
        const ready = yield* readFor(document, bytes, source);
        const made = yield* makeVersion(document, bytes, source, { author: "file" }, ready);
        yield* setMark(id, mark);
        yield* setProblem(id);
        return { document, made };
      }),
    ),
  );
  if (followed) yield* announceMade(followed.document, followed.made, { author: "file" });
});

/** Looks at one followed file; what stops the look shows on the document,
 * while it is still followed. */
const pollOne = Effect.fn(function* (id: string, source: string) {
  yield* lookAt(id, source).pipe(
    Effect.catchTag("NOT_A_PDF", () => lookProblem(id, source, "Its file isn't a readable PDF.")),
    Effect.catchTag("PDF_PROTECTED", () =>
      lookProblem(id, source, "Its file is protected by a password."),
    ),
    Effect.catchTag("FILE_UNREADABLE", () => lookProblem(id, source, "Its file can't be read.")),
    Effect.catchTag("PDF_IO", (failed) =>
      lookProblem(id, source, "Its file can't be read.").pipe(
        Effect.andThen(
          Effect.logWarning("A followed file couldn't be read", Cause.die(failed.cause)),
        ),
      ),
    ),
  );
});

/** Looks at every file followed now. */
export const poll = Effect.gen(function* () {
  const library = yield* PdfLibrary;
  for (const document of (yield* library.store.get).documents) {
    const source = document.source;
    if (!source || !follows(document, source)) continue;
    yield* pollOne(document.id, source).pipe(
      // Removed meanwhile: nothing to follow.
      Effect.catchTag("DOCUMENT_NOT_FOUND", () => Effect.void),
    );
  }
});

/** Turns following on or off, in the lane, so a version being saved lands
 * first. Its mark goes first: the next look reads the file, which becomes
 * the latest if it differs. */
export const setFollowing = Effect.fn(function* (id: string, following: boolean) {
  const library = yield* PdfLibrary;
  yield* library.serial(
    Effect.gen(function* () {
      yield* forget(id);
      yield* changeDocument(id, (kept) => {
        kept.following = following;
        if (!following) delete kept.followProblem;
      });
    }),
  );
});

/** Deletes a document, its versions and comments; the file it followed
 * stays. In the lane, so no version is being saved into its files; once
 * begun, its files go with its record, even if its caller stops waiting. */
export const remove = Effect.fn(function* (id: string) {
  const library = yield* PdfLibrary;
  yield* library.serial(
    Effect.gen(function* () {
      yield* find(id);
      const pictured = (yield* library.store.get).comments.filter(
        (comment) => comment.document === id && comment.snapshot,
      );
      yield* library.store.change((draft) => {
        draft.documents = draft.documents.filter((each) => each.id !== id);
        draft.comments = draft.comments.filter((each) => each.document !== id);
      });
      yield* forget(id);
      yield* io(() => rm(library.path(join("documents", id)), { recursive: true, force: true }));
      for (const comment of pictured)
        yield* io(() => rm(library.path(snapshotFile(comment.id)), { force: true }));
    }).pipe(Effect.uninterruptible),
  );
});

/** The person looked at version `n`. */
export const seen = Effect.fn(function* (id: string, n: number) {
  const document = yield* find(id);
  if (document.seen >= n) return;
  yield* changeDocument(id, (kept) => {
    kept.seen = Math.max(kept.seen, n);
  });
});
