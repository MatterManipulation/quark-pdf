// The PDFs the window draws, read with pdf.js.
import type { PDFDataRangeTransport, PDFDocumentProxy } from "pdfjs-dist";
import { pdfjs } from "./carried-pdfjs.js";

export type { PDFDocumentProxy };

/** A version's file up to this long is read whole: one request is sooner on a
 * slow link than the few round trips its spans take. */
const WHOLE_MOST = 2_000_000;
/** The least pdf.js asks of a longer file at once. */
const SPAN = 65_536;
/** A version's file up to this long goes on being read, a span at a time, while
 * nothing else of it is asked for: once read, a lost connection takes nothing. */
const REST_MOST = 30_000_000;
/** How long a span lost with the connection waits to be asked again: twice as
 * long each time it is lost anew, up to the most. */
const AGAIN_MS = 2_000;
const AGAIN_MOST_MS = 10_000;

/** A version's file, read by the spans pdf.js asks `range` for until `stop`.
 * pdf.js can't be told a span failed, and would wait for it for good, so one
 * that won't come stops the document. */
class Spans {
  /** Whether the document is open: a span lost with the connection is asked
   * again from then on, so its page fills in once the connection is back. */
  isOpen = false;

  constructor(
    readonly url: string,
    readonly range: PDFDataRangeTransport,
    readonly stop: AbortController,
  ) {
    range.requestDataRange = (begin, end) => void this.read(begin, end);
  }

  async read(begin: number, end: number, wait = AGAIN_MS) {
    const { signal } = this.stop;
    let bytes: ArrayBuffer;
    try {
      const response = await fetch(this.url, {
        headers: { range: `bytes=${begin}-${end - 1}` },
        // Through the browser's cache, one link's spans wait for each other.
        cache: "no-store",
        signal,
      });
      // Matter answers so while the file's computer can't be reached.
      if (response.status >= 500) throw new Error();
      // The file was removed.
      if (response.status !== 206) return this.stop.abort();
      bytes = await response.arrayBuffer();
    } catch {
      if (!this.isOpen) this.stop.abort();
      const next = Math.min(wait * 2, AGAIN_MOST_MS);
      if (!signal.aborted) setTimeout(() => this.read(begin, end, next), wait);
      return;
    }
    if (!signal.aborted) this.range.onDataRange(begin, new Uint8Array(bytes));
  }
}

/** The whole file at `url`. */
async function readWhole(url: string, signal: AbortSignal): Promise<Uint8Array> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error("The PDF's file couldn't be read.");
  return new Uint8Array(await response.arrayBuffer());
}

/** What `use` makes of the PDF at `url`; `use` says when it is open
 * (`Spans.isOpen`). A version gives its `length` in bytes, and a long one is
 * read by spans, and to its end where `readsRest` (`REST_MOST`); a file that
 * may change gives none, and is read whole. `stop` lets the PDF go, and fails
 * what isn't made yet. */
function readPdf<A>(
  url: string,
  length = 0,
  stop: AbortController,
  readsRest: boolean,
  use: (pdf: PDFDocumentProxy, opened: () => void) => Promise<A>,
): Promise<A> {
  const { signal } = stop;
  const read = async () => {
    const whole = length > WHOLE_MOST ? undefined : readWhole(url, signal);
    const [{ getDocument, PDFDataRangeTransport, worker }, data] = await Promise.all([
      pdfjs(),
      whole,
    ]);
    const spans = data ? undefined : new Spans(url, new PDFDataRangeTransport(length, null), stop);
    const source = spans
      ? {
          range: spans.range,
          rangeChunkSize: SPAN,
          disableStream: true,
          disableAutoFetch: !readsRest,
        }
      : { data };
    signal.throwIfAborted();
    const task = getDocument({ ...source, worker, ...DECODERS, verbosity: 0 });
    signal.addEventListener("abort", () => void task.destroy());
    return use(await task.promise, () => {
      if (spans) spans.isOpen = true;
    });
  };
  // What pdf.js was asked may never settle once it is let go.
  const stopped = new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () => reject(new Error("The PDF's file couldn't be read.")));
  });
  return Promise.race([read(), stopped]);
}

/** Documents open now, by their file's link: a version's file never changes,
 * so one stays good for as long as it is kept. Only versions are read
 * through it; a draft's drawing reads its file anew (`drawPages`). */
const open = new Map<string, { pdf: Promise<PDFDocumentProxy>; stop: AbortController }>();
const KEEP = 8;

/** The PDF at `url` (a `client.fileUrl` link), `length` bytes long, opened
 * once and kept a while. */
export function loadPdf(url: string, length: number): Promise<PDFDocumentProxy> {
  const kept = open.get(url);
  if (kept) {
    // Most recently used last, so the oldest goes first.
    open.delete(url);
    open.set(url, kept);
    return kept.pdf;
  }
  const stop = new AbortController();
  const pdf = readPdf(url, length, stop, length <= REST_MOST, async (pdf, opened) => {
    // Nothing of it shows before its pages' sizes are read.
    await pageSizes(pdf);
    opened();
    return pdf;
  });
  open.set(url, { pdf, stop });
  stop.signal.addEventListener("abort", () => {
    if (open.get(url)?.stop === stop) open.delete(url);
  });
  pdf.catch(() => stop.abort());
  for (const oldest of open.values()) {
    if (open.size <= KEEP) break;
    oldest.stop.abort();
  }
  return pdf;
}

/** Each page's size in points, at scale 1. The pages are asked for at once:
 * their records may be spread through the file, a round trip each. */
export function pageSizes(pdf: PDFDocumentProxy): Promise<{ width: number; height: number }[]> {
  return Promise.all(
    Array.from({ length: pdf.numPages }, async (_, index) => {
      const { width, height } = (await pdf.getPage(index + 1)).getViewport({ scale: 1 });
      return { width, height };
    }),
  );
}

/** What `use` makes of the PDF at `url`, read on its own, then let go; or
 * once `signal` stops it. `length` is its file's, as `readPdf` takes it. */
async function readOnce<A>(
  url: string,
  length: number | undefined,
  use: (pdf: PDFDocumentProxy) => Promise<A>,
  signal?: AbortSignal,
): Promise<A> {
  const stop = new AbortController();
  const stopped = () => stop.abort();
  signal?.addEventListener("abort", stopped);
  try {
    return await readPdf(url, length, stop, false, use);
  } finally {
    signal?.removeEventListener("abort", stopped);
    stop.abort();
  }
}

/** Where pdf.js reads its decoders of the images scans are saved as (JPEG 2000;
 * fax and JBIG2), each with the first such image: files of the package (`files`
 * in quark.json). It fetches them itself: by default it asks through any open
 * document, and were that one closed first, no scan would ever be drawn. */
const DECODERS = {
  wasmUrl: new URL("./files/", import.meta.url).href,
  useWorkerFetch: true,
};

/** Draws `page` `width` pixels wide on a canvas of its own. */
async function drawn(pdf: PDFDocumentProxy, number: number, width: number, immediate = false) {
  const page = await pdf.getPage(number);
  const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const task = page.render({ canvas, viewport });
  if (immediate) {
    // pdf.js 6.5.438 starts drawing in a promise continuation. Switch just
    // this task to its promise scheduler before that starts: print intent
    // also skips frames, but changes annotations and optional content.
    const internal = task._internalRenderTask as unknown as {
      _useRequestAnimationFrame: boolean;
    };
    if (typeof internal?._useRequestAnimationFrame !== "boolean")
      throw new Error("This version of PDF.js can't draw pages in the background.");
    internal._useRequestAnimationFrame = false;
  }
  await task.promise;
  return canvas;
}

/** How many covers stay drawn: more than a library shows at once. */
const COVERS_KEPT = 64;

/** The first page of the version at `url`, `length` bytes long, drawn `width`
 * pixels wide, as an image's data URL; kept by link, the `COVERS_KEPT` asked
 * for last. It reads the file on its own, and lets it go once drawn, so a
 * library of many documents doesn't push out the ones being read. */
const thumbnails = new Map<string, Promise<string>>();
export function thumbnail(url: string, length: number, width: number): Promise<string> {
  const key = `${url}#${width}`;
  const kept = thumbnails.get(key);
  const made =
    kept ??
    readOnce(url, length, async (pdf) => (await drawn(pdf, 1, width)).toDataURL("image/png"));
  if (!kept) made.catch(() => thumbnails.delete(key));
  // Asked for last, it is the last to go.
  thumbnails.delete(key);
  thumbnails.set(key, made);
  const [oldest] = thumbnails.keys();
  if (thumbnails.size > COVERS_KEPT && oldest !== undefined) thumbnails.delete(oldest);
  return made;
}

/** The most a drawn page may be, base64, before it's sent as a JPEG instead. */
const PNG_MOST = 1_500_000;

/** Pages of the PDF at `url`, each drawn `width` pixels wide on white, as
 * base64 images: PNG, crisp for text, or JPEG for a page too heavy for one.
 * Read from the bytes there as it is asked, never from a copy kept for its
 * link, as a draft is rebuilt at the same path; a version gives its `length`
 * in bytes (`readPdf`). `signal` stops it. */
export function drawPages(
  url: string,
  length: number | undefined,
  pages: readonly number[],
  width: number,
  signal: AbortSignal,
): Promise<string[]> {
  const draw = async (pdf: PDFDocumentProxy) => {
    const images: string[] = [];
    for (const number of pages) {
      signal.throwIfAborted();
      const canvas = await drawn(pdf, number, width, true);
      const png = canvas.toDataURL("image/png").split(",")[1] ?? "";
      images.push(
        png.length <= PNG_MOST ? png : (canvas.toDataURL("image/jpeg", 0.9).split(",")[1] ?? ""),
      );
      canvas.width = 0;
      canvas.height = 0;
    }
    return images;
  };
  return readOnce(url, length, draw, signal);
}
