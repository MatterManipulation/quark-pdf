// Pictures for agents: pages drawn as the person sees them, and what the
// person marked. Each goes to the agent attached after the tool's answer,
// after a line naming it, as many as the budget holds.
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { QUARK_LIMITS } from "@matter/sdk";
import { Call } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import type { Drawing } from "./drawing.js";
import { NO_DOCUMENT, PAGES_NOT_FOUND } from "./errors.js";
import { readGiven } from "./given.js";
import { changeIfThere, find, PdfLibrary, versionOf } from "./library.js";
import { kindOf, snapshotFile } from "./model.js";
import { pageCount, unread } from "./pdf-text.js";
import { pagesIn } from "./ranges.js";
import { type Feedback, type InputOf, LOOK_MOST_PAGES, LOOK_WIDTH } from "./service.js";

/** The most picture bytes an answer carries, leaving room under a whole
 * answer's bytes for its text. */
const PICTURE_BUDGET = QUARK_LIMITS.resultBytes - 1_000_000;
/** The most pictures one answer carries, as Matter takes them
 * (`TOOL_IMAGES_PER_CALL`, Matter's `src/sdk/images.ts`); it becomes
 * `QUARK_LIMITS.images` once the kit exports it. */
const PICTURES_PER_ANSWER = 8;

export const moreFrom = (page: number) =>
  `Stopped before page ${page}; ask for pages from ${page} on.`;

/** What `look` draws: a version's file, or a draft the agent built. */
const lookTarget = Effect.fn(function* (input: {
  readonly document?: string;
  readonly version?: number;
  readonly path?: string;
}) {
  if (input.path) {
    const path = input.path;
    const bytes = yield* readGiven(path);
    const pages = yield* pageCount(bytes).pipe(Effect.mapError((failed) => unread(failed, path)));
    return { at: { file: path }, pages, name: basename(path) };
  }
  if (!input.document) return yield* new NO_DOCUMENT();
  const library = yield* PdfLibrary;
  const document = yield* find(input.document);
  const version = yield* versionOf(document, input.version);
  return {
    at: { file: library.path(version.file), bytes: version.bytes },
    pages: version.pages,
    name: `${document.title}, v${version.n}`,
  };
});

/** Draws the pages asked for: the answer says what they are and what was
 * left for another call, and each page follows it. */
export const look = (drawing: Drawing) =>
  Effect.fn(function* (input: InputOf<"look">) {
    const target = yield* lookTarget(input);
    const wanted = input.pages ? pagesIn(input.pages, target.pages) : [1];
    if (!wanted)
      return yield* new PAGES_NOT_FOUND({
        of: target.name,
        range: input.pages ?? "",
        pages: target.pages,
      });
    const pages = wanted.slice(0, LOOK_MOST_PAGES);
    const drawn = yield* drawing.draw({ ...target.at, pages, width: input.width ?? LOOK_WIDTH });
    let spent = 0;
    let cut: number | undefined;
    for (const [index, page] of pages.entries()) {
      const image = drawn[index];
      if (!image) continue;
      if (spent + image.data.length > PICTURE_BUDGET) {
        cut = page;
        break;
      }
      spent += image.data.length;
      yield* Call.attach(
        { text: `Page ${page}:` },
        { image: image.data, mimeType: image.mimeType },
      );
    }
    const rest = cut ?? wanted[pages.length];
    return `Pages of ${target.name}, as the person sees them.${rest === undefined ? "" : ` ${moreFrom(rest)}`}`;
  });

/** Pictures of what the person marked, each after the line naming its thread,
 * as many as the budget holds; then what was left out, and why. Those left
 * out wait (`pictureWaiting`), and go first next time; a new thread's next,
 * then, with "all", the rest. */
export const markedPictures = Effect.fn(function* (
  feedback: Feedback,
  pictures: "new" | "all",
  waiting: ReadonlySet<string>,
) {
  const library = yield* PdfLibrary;
  const threads = new Map(feedback.threads.map((thread) => [thread.id, thread]));
  const rank = (id: string) => (waiting.has(id) ? 0 : threads.get(id)?.new ? 1 : 2);
  const ranked = [...feedback.pictures].sort((a, b) => rank(a) - rank(b));
  // Pictures the agent has seen are sent again only when asked for.
  const seen = ranked.filter((id) => rank(id) === 2);
  const order = pictures === "all" ? ranked : ranked.filter((id) => rank(id) < 2);
  let spent = 0;
  let sent = 0;
  const skipped: string[] = [];
  for (const id of order) {
    const image = yield* Effect.promise(() =>
      readFile(library.path(snapshotFile(id))).catch(() => undefined),
    );
    const mimeType = image && kindOf(image);
    if (!mimeType) continue;
    if (sent === PICTURES_PER_ANSWER || spent + image.length > PICTURE_BUDGET) {
      skipped.push(id);
      continue;
    }
    sent += 1;
    spent += image.length;
    const thread = threads.get(id);
    yield* Call.attach(
      {
        text: `Thread ${id}${thread?.page ? `, page ${thread.page}` : ""} of v${thread?.version}: what the person marked, as they saw it.`,
      },
      { image, mimeType },
    );
  }
  // What went no longer waits; what had no room waits for the next read.
  yield* changeIfThere((draft) => {
    for (const comment of draft.comments) {
      if (skipped.includes(comment.id)) comment.pictureWaiting = true;
      else if (order.includes(comment.id)) delete comment.pictureWaiting;
    }
    return true;
  });
  if (skipped.length)
    yield* Call.attach({
      text: `No room for the pictures of ${skipped.join(", ")}: the next matter_pdf_feedback sends them first.`,
    });
  if (pictures === "new" && seen.length)
    yield* Call.attach({
      text: `Left out the pictures of ${seen.length} thread${seen.length === 1 ? "" : "s"} you've seen; pictures: "all" adds them.`,
    });
});
