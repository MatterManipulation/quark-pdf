// Each document as a gluon of kind `document`, by its id: held in another
// quark (beside a Code thread, say) and drawn there by `ui/DocumentGluon.tsx`,
// described as `described.ts` says.
import { Gluons, type Handlers } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { described } from "./described.js";
import { PdfLibrary } from "./library.js";
import { type Library, newestFirst } from "./model.js";

export const DocumentGluon = Gluons.of("document");

/** Finds by title or by the followed file's name, newest first. */
export const documentHolders = Effect.gen(function* () {
  const { store } = yield* PdfLibrary;
  return {
    find: Effect.fn(function* ({ query, limit }) {
      const words = (query ?? "").trim().toLowerCase();
      const { documents } = yield* store.get;
      const matches = newestFirst(documents).filter(
        (document) =>
          !words ||
          document.title.toLowerCase().includes(words) ||
          (document.source?.toLowerCase().split(/[\\/]/).at(-1)?.includes(words) ?? false),
      );
      return {
        items: matches
          .slice(0, limit)
          .map((document) => ({ id: document.id, title: described(document).title })),
        more: matches.length > limit,
      };
    }),
    describe: Effect.fn(function* ({ id }) {
      const document = (yield* store.get).documents.find((each) => each.id === id);
      return document ? described(document) : { gone: true as const };
    }),
  } satisfies Handlers<typeof DocumentGluon>;
});

/** What each document's description is, by id, as JSON. */
const descriptions = (library: Readonly<Library>): ReadonlyMap<string, string> =>
  new Map(library.documents.map((document) => [document.id, JSON.stringify(described(document))]));

/** Tells Matter of each document whose description changed, appeared or
 * went, after each change to the library: whoever holds one sees it now. */
export const announceChanges = Effect.gen(function* () {
  const { store } = yield* PdfLibrary;
  const first = descriptions(yield* store.get);
  yield* store.changes.pipe(
    Stream.mapAccum(
      () => first,
      (before, library) => {
        const now = descriptions(library);
        const ids = new Set([...before.keys(), ...now.keys()]);
        return [now, [...ids].filter((id) => before.get(id) !== now.get(id))] as const;
      },
    ),
    Stream.runForEach((id) => Gluons.changed("document", id)),
    Effect.forkScoped,
  );
});
