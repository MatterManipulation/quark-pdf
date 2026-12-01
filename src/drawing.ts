// Pages drawn as the person sees them. The quark's process has no canvas, so
// it asks Matter's window: each drawing waits in `pages`' state, which the
// UI's Controller follows, draws with pdf.js and answers.
import { randomUUID } from "node:crypto";
import { State } from "@matter/sdk/backend";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import { PAGES_NOT_DRAWN, PAGES_UNAVAILABLE } from "./errors.js";
import { PNG } from "./model.js";
import { pagesService } from "./service.js";

/** How long a drawing waits for Matter's window to draw it. */
const DRAW_TIMEOUT = "20 seconds";
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const JPEG = [0xff, 0xd8, 0xff];
/** The most of the window's own words a failure keeps. */
const ERROR_CHARS = 500;

/** A page as drawn: its image and kind. */
export interface DrawnPage {
  readonly data: Uint8Array;
  readonly mimeType: "image/png" | "image/jpeg";
}

const kindOf = (data: Uint8Array): DrawnPage["mimeType"] | undefined =>
  PNG.every((byte, index) => data[index] === byte)
    ? "image/png"
    : JPEG.every((byte, index) => data[index] === byte)
      ? "image/jpeg"
      : undefined;

/** The pages as the window drew them, each a base64 PNG or JPEG. */
const pagesOf = (images: readonly string[]): DrawnPage[] | undefined => {
  const pages: DrawnPage[] = [];
  for (const image of images) {
    const data = Buffer.from(image, "base64");
    const mimeType = kindOf(data);
    if (!mimeType || data.length > MAX_IMAGE_BYTES) return undefined;
    pages.push({ data, mimeType });
  }
  return pages;
};

type Waiting = Deferred.Deferred<readonly DrawnPage[], PAGES_NOT_DRAWN>;

export const makeDrawing = Effect.gen(function* () {
  const state = yield* State.memory(pagesService.state, { drawings: [] });
  /** Each drawing's answer, by its id, for as long as its entry is in `state`. */
  const waiting = yield* Ref.make<ReadonlyMap<string, Waiting>>(new Map());
  /** Answers the drawing that waits under `id`; one that no longer waits takes nothing. */
  const settle = (id: string, how: (answer: Waiting) => Effect.Effect<boolean>) =>
    Effect.flatMap(Ref.get(waiting), (all) => {
      const answer = all.get(id);
      return answer ? Effect.asVoid(how(answer)) : Effect.void;
    });

  /** Draws `pages` of the PDF at `file`, `width` pixels wide. */
  const draw = Effect.fn(function* (file: string, pages: readonly number[], width: number) {
    const id = randomUUID();
    const answer = yield* Deferred.make<readonly DrawnPage[], PAGES_NOT_DRAWN>();
    return yield* Effect.acquireUseRelease(
      Effect.andThen(
        Ref.update(waiting, (all) => new Map(all).set(id, answer)),
        state.change((draft) => {
          draft.drawings.push({ id, file, pages: [...pages], width });
        }),
      ),
      () =>
        Deferred.await(answer).pipe(
          Effect.timeoutOrElse({
            duration: DRAW_TIMEOUT,
            orElse: () => Effect.fail(new PAGES_UNAVAILABLE({ file })),
          }),
        ),
      () =>
        Effect.andThen(
          Ref.update(waiting, (all) => {
            const left = new Map(all);
            left.delete(id);
            return left;
          }),
          state.change((draft) => {
            draft.drawings = draft.drawings.filter((each) => each.id !== id);
          }),
        ),
    );
  });

  return {
    draw,
    /** What the window's Controller follows and answers. */
    handlers: {
      state,
      drawn: ({ drawing, images }: { drawing: string; images: readonly string[] }) =>
        settle(drawing, (answer) => {
          const pages = pagesOf(images);
          return pages
            ? Deferred.succeed(answer, pages)
            : Deferred.fail(
                answer,
                new PAGES_NOT_DRAWN({ error: "The window drew a page that isn't an image." }),
              );
        }),
      failed: ({ drawing, message }: { drawing: string; message: string }) =>
        settle(drawing, (answer) =>
          Deferred.fail(answer, new PAGES_NOT_DRAWN({ error: message.slice(0, ERROR_CHARS) })),
        ),
    },
  };
});

export type Drawing = Effect.Success<typeof makeDrawing>;
