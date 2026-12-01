// pdf.js in the quark's process, for what agents read and what changed between
// versions; the window draws the pages with its own copy.

import * as Effect from "effect/Effect";
import {
  getDocument,
  PasswordException,
  type PDFDocumentProxy,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import * as worker from "pdfjs-dist/legacy/build/pdf.worker.mjs";
import { NOT_A_PDF, PDF_PROTECTED } from "./errors.js";
import { io, PdfIo } from "./io.js";
import type { TextRun } from "./quotes.js";
import { repairText } from "./text.js";

// pdf.js parses on this thread with the worker's code when it finds it here,
// rather than loading the worker's file, which the bundle doesn't carry.
(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker;

/** What one page says, and its size in points. */
export interface PageText {
  text: string;
  width: number;
  height: number;
}

/** Whether `bytes` look like a whole PDF: its header, and the end marker a
 * writer puts last, so a file still being written isn't taken for one. */
export function looksComplete(bytes: Uint8Array): boolean {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 1024));
  const tail = new TextDecoder("latin1").decode(bytes.subarray(Math.max(0, bytes.length - 2048)));
  return head.includes("%PDF-") && tail.includes("%%EOF");
}

/** Why pdf.js couldn't read `file`: it wants a password, as its own exception
 * says (never its words), or it isn't a whole PDF. */
export const unread = (failed: PdfIo, file: string) =>
  failed.cause instanceof PasswordException ? new PDF_PROTECTED({ file }) : new NOT_A_PDF({ file });

const withPdf = <A>(bytes: Uint8Array, use: (pdf: PDFDocumentProxy) => Effect.Effect<A, PdfIo>) =>
  Effect.acquireUseRelease(
    Effect.try({
      // pdf.js keeps the buffer it's given: a copy leaves the caller's as it was.
      try: () =>
        getDocument({
          data: new Uint8Array(bytes),
          disableFontFace: true,
          useSystemFonts: false,
          verbosity: 0,
        }),
      catch: (cause) => new PdfIo({ cause }),
    }),
    (task) => io(() => task.promise).pipe(Effect.flatMap(use), Effect.exit),
    (task) => io(() => task.destroy()),
  ).pipe(
    // As with finally, a failed cleanup is the answer even when the read failed too.
    Effect.flatten,
  );

type Item = Awaited<
  ReturnType<Awaited<ReturnType<PDFDocumentProxy["getPage"]>>["getTextContent"]>
>["items"][number];
const isText = (item: Item): item is Extract<Item, { str: string }> => "str" in item;

/** Each page's text and size, and the title the PDF gives itself, if any. */
export const readPdf = (bytes: Uint8Array) =>
  withPdf(
    bytes,
    Effect.fn(function* (pdf) {
      const pages: PageText[] = [];
      for (let number = 1; number <= pdf.numPages; number++) {
        const page = yield* io(() => pdf.getPage(number));
        const { width, height } = page.getViewport({ scale: 1 });
        const content = yield* io(() => page.getTextContent({ disableNormalization: true }));
        const text = content.items
          .filter(isText)
          .map((item) => repairText(item.str) + (item.hasEOL ? "\n" : ""))
          .join("");
        pages.push({ text, width, height });
        page.cleanup();
      }
      const { info } = yield* io(() => pdf.getMetadata()).pipe(
        Effect.orElseSucceed(() => ({ info: {} })),
      );
      const title = (info as { Title?: unknown }).Title;
      return {
        pages,
        ...(typeof title === "string" && title.trim() ? { title: title.trim() } : {}),
      };
    }),
  );

/** How many pages the PDF has. */
export const pageCount = (bytes: Uint8Array) =>
  withPdf(bytes, (pdf) => Effect.succeed(pdf.numPages));

/** The runs of text on page `number`, each with the box it covers. */
export const pageRuns = (bytes: Uint8Array, number: number) =>
  withPdf(
    bytes,
    Effect.fn(function* (pdf) {
      const page = yield* io(() => pdf.getPage(number));
      const viewport = page.getViewport({ scale: 1 });
      const content = yield* io(() => page.getTextContent({ disableNormalization: true }));
      const runs: TextRun[] = [];
      for (const item of content.items) {
        if (!isText(item) || !item.str) continue;
        const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = item.transform as number[];
        const size = item.height || Math.hypot(c, d);
        const length = Math.hypot(a, b) || 1;
        // Along the run from its baseline's start, and up from it, in the page's space.
        const along = [a / length, b / length] as const;
        const up = [-along[1], along[0]] as const;
        const corner = (x: number, y: number) =>
          viewport.convertToViewportPoint(
            e + along[0] * x + up[0] * y,
            f + along[1] * x + up[1] * y,
          ) as [number, number];
        const points = [
          corner(0, -0.22 * size),
          corner(item.width, -0.22 * size),
          corner(0, 0.9 * size),
          corner(item.width, 0.9 * size),
        ];
        const xs = points.map(([x]) => x);
        const ys = points.map(([, y]) => y);
        const clamp = (value: number) => Math.min(1, Math.max(0, value));
        const x = clamp(Math.min(...xs) / viewport.width);
        const y = clamp(Math.min(...ys) / viewport.height);
        runs.push({
          str: repairText(item.str),
          box: {
            x,
            y,
            w: clamp(Math.max(...xs) / viewport.width) - x,
            h: clamp(Math.max(...ys) / viewport.height) - y,
          },
        });
      }
      page.cleanup();
      return runs;
    }),
  );
