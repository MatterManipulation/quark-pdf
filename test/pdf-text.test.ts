// pdf.js is the upstream here: reads keep the same coded failure even when
// loading or releasing its task rejects. No page or backend process is started.
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { afterEach, vi } from "vitest";
import { PdfIo } from "../src/io.js";
import { pageCount } from "../src/pdf-text.js";

const upstream = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("pdfjs-dist/legacy/build/pdf.mjs", async (read) => ({
  ...(await read<object>()),
  getDocument: upstream.load,
}));
afterEach(() => upstream.load.mockReset());

it.effect("a loading task creation error keeps its native cause in PDF_IO", () =>
  Effect.gen(function* () {
    const cause = new Error("task refused");
    upstream.load.mockImplementation(() => {
      throw cause;
    });
    const failed = yield* Effect.flip(pageCount(new Uint8Array()));
    expect(failed).toBeInstanceOf(PdfIo);
    expect(failed.cause).toBe(cause);
  }),
);

it.effect.each([false, true])(
  "a cleanup rejection stays PDF_IO, including after a failed read (%s)",
  (readFailed) =>
    Effect.gen(function* () {
      const cause = new Error("cleanup refused");
      upstream.load.mockImplementation(() => ({
        promise: readFailed
          ? Promise.reject(new Error("load refused"))
          : Promise.resolve({ numPages: 2 }),
        destroy: () => Promise.reject(cause),
      }));
      const failed = yield* Effect.flip(pageCount(new Uint8Array()));
      expect(failed).toBeInstanceOf(PdfIo);
      expect(failed.cause).toBe(cause);
    }),
);
