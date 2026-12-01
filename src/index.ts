import { homedir } from "node:os";
import { defineQuark, implement, Palette } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { comment, deleteComment, reply, setStatus } from "./comments.js";
import { makeDrawing } from "./drawing.js";
import { followFiles } from "./following.js";
import { announceChanges, DocumentGluon, documentHolders } from "./gluon.js";
import { handOff, hearGone, takeBack } from "./handoff.js";
import { commentOf, PdfLibrary } from "./library.js";
import type { Library } from "./model.js";
import { paletteOf } from "./palette.js";
import { commands, pagesService, pdfService, toolsService } from "./service.js";
import { implementTools } from "./tools.js";
import { open, remove, seen, setFollowing } from "./versions.js";

const person = { author: "person" } as const;

export default defineQuark({
  services: [pdfService, pagesService, toolsService, DocumentGluon],
  commands,
  provide: PdfLibrary.layer,
  start: Effect.gen(function* () {
    const { store } = yield* PdfLibrary;
    const drawing = yield* makeDrawing;
    yield* followFiles;
    // The palette's index, as the run starts and after each change. Matter
    // sends nothing when it is the one it has; one it refuses is logged, and
    // the next change publishes again.
    const publishIndex = (library: Library) =>
      Palette.publish(paletteOf(library, homedir())).pipe(
        Effect.catch((refused) =>
          Effect.logWarning("The palette's index was refused").pipe(
            Effect.annotateLogs({ code: refused.code }),
          ),
        ),
      );
    yield* publishIndex(yield* store.get);
    yield* store.changes.pipe(Stream.runForEach(publishIndex), Effect.forkScoped);
    // An agent gone for good, as Matter hears it in this run: the documents it
    // works on say so. One gone while PDF wasn't running is found as a
    // hand-off to it is refused.
    yield* hearGone;
    yield* announceChanges;
    return [
      implement(pdfService, {
        state: store,
        addFile: Effect.fn(function* ({ path }) {
          return { id: (yield* open(path, person)).document.id };
        }),
        remove: ({ document }) => remove(document),
        setFollowing: ({ document, following }) => setFollowing(document, following),
        comment: ({ document, version, anchor, body, snapshot }) =>
          comment({
            document,
            version,
            anchor,
            body,
            by: person,
            ...(snapshot ? { snapshot } : {}),
          }),
        reply: Effect.fn(function* ({ comment: id, body }) {
          yield* reply(id, body, person);
          return yield* commentOf(id);
        }),
        setStatus: ({ comment: id, status }) => setStatus(id, status),
        deleteComment: ({ comment: id }) => deleteComment(id),
        handOff: ({ document, seen, to }) => handOff(document, { seen, to }),
        takeBack: ({ document }) => takeBack(document),
        seen: ({ document, version }) => seen(document, version),
      }),
      implement(pagesService, drawing.handlers),
      implement(DocumentGluon, yield* documentHolders),
      implementTools(drawing),
    ];
  }),
});
