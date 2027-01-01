// pdf.js in the window: it parses on the window's own thread, with the
// worker's code bundled in, as the build carries no worker file to load.
import { getDocument, type PDFDocumentProxy } from "pdfjs-dist";
import * as worker from "pdfjs-dist/build/pdf.worker.mjs";

(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker;

export type { PDFDocumentProxy };

/** Documents open now, by their file's link: a version's file never changes,
 * so one stays good for as long as it is kept. Only versions are read
 * through it; a draft's drawing reads its file anew (`drawPages`). */
const open = new Map<string, { pdf: Promise<PDFDocumentProxy>; close(): void }>();
const KEEP = 8;

/** The PDF at `url` (a `client.fileUrl` link), opened once and kept a while. */
export function loadPdf(url: string): Promise<PDFDocumentProxy> {
  const kept = open.get(url);
  if (kept) {
    // Most recently used last, so the oldest goes first.
    open.delete(url);
    open.set(url, kept);
    return kept.pdf;
  }
  let task: ReturnType<typeof getDocument> | undefined;
  const pdf = fetch(url)
    .then((response) => {
      if (!response.ok) throw new Error("The PDF's file couldn't be read.");
      return response.arrayBuffer();
    })
    .then((data) => {
      task = getDocument({ data: new Uint8Array(data), ...DECODERS, verbosity: 0 });
      return task.promise;
    });
  open.set(url, { pdf, close: () => void task?.destroy() });
  pdf.catch(() => open.delete(url));
  for (const [oldest, entry] of open) {
    if (open.size <= KEEP) break;
    open.delete(oldest);
    entry.close();
  }
  return pdf;
}

/** Each page's size in points, at scale 1. */
export async function pageSizes(
  pdf: PDFDocumentProxy,
): Promise<{ width: number; height: number }[]> {
  const sizes = [];
  for (let number = 1; number <= pdf.numPages; number++) {
    const { width, height } = (await pdf.getPage(number)).getViewport({ scale: 1 });
    sizes.push({ width, height });
  }
  return sizes;
}

/** The PDF at `url` as its file is now, read on its own and let go once
 * `use` is done with it, or once `signal` stops it. */
async function readOnce<A>(
  url: string,
  signal: AbortSignal | undefined,
  use: (pdf: PDFDocumentProxy) => Promise<A>,
): Promise<A> {
  const response = await fetch(url, signal ? { signal } : {});
  if (!response.ok) throw new Error("The PDF's file couldn't be read.");
  const task = getDocument({
    data: new Uint8Array(await response.arrayBuffer()),
    ...DECODERS,
    verbosity: 0,
  });
  const stop = () => void task.destroy();
  signal?.addEventListener("abort", stop);
  try {
    return await use(await task.promise);
  } finally {
    signal?.removeEventListener("abort", stop);
    await task.destroy();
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

/** The first page drawn `width` pixels wide, as an image's data URL; kept by
 * link, the `COVERS_KEPT` asked for last. It reads the file on its own, and
 * lets it go once drawn, so a library of many documents doesn't push out the
 * ones being read. */
const thumbnails = new Map<string, Promise<string>>();
export function thumbnail(url: string, width: number): Promise<string> {
  const key = `${url}#${width}`;
  const kept = thumbnails.get(key);
  const made =
    kept ??
    readOnce(url, undefined, async (pdf) => (await drawn(pdf, 1, width)).toDataURL("image/png"));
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
 * link, as a draft is rebuilt at the same path; `signal` stops it. */
export function drawPages(
  url: string,
  pages: readonly number[],
  width: number,
  signal: AbortSignal,
): Promise<string[]> {
  return readOnce(url, signal, async (pdf) => {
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
  });
}
