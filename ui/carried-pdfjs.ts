// pdf.js itself. Matter loads the window's code as it starts and as a phone
// connects, PDF open or not, so pdf.js stays out of it: it and its worker are
// files of the package (`files` in quark.json), loaded once a page is to be
// drawn.
import type * as Pdfjs from "pdfjs-dist";

/** The link of a file of the package, once the browser holds it: a module or
 * a worker that fails to load can stay failed for as long as the page is
 * open. It names this code's own revision, so it is kept for good, and a
 * newer version's file is never taken for it. */
async function carried(file: string): Promise<string> {
  const { search } = new URL(import.meta.url);
  const { href } = new URL(`./files/${file}${search}`, import.meta.url);
  const response = await fetch(href);
  if (!response.ok) throw new Error("PDF.js couldn't be read.");
  await response.arrayBuffer();
  return href;
}

async function load() {
  const [pdfjs, workerSrc] = await Promise.all([
    carried("pdf.min.mjs").then((link): Promise<typeof Pdfjs> => import(link)),
    carried("pdf.worker.min.mjs"),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
  // In Matter's iPhone app, whose page is at matter-phone:, a worker is untried,
  // and one that never answers would leave every PDF undrawn. Given the
  // worker's module, pdf.js parses on the page's thread there.
  if (new URL(workerSrc).protocol === "matter-phone:")
    (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = await import(workerSrc);
  return { ...pdfjs, worker: new pdfjs.PDFWorker({ verbosity: 0 }) };
}

let loaded: ReturnType<typeof load> | undefined;

/** pdf.js, and the one `worker` every document is parsed on, off the page's
 * thread where it can be. What couldn't be loaded is asked for again the next time. */
export function pdfjs() {
  loaded ??= load().catch((error: unknown) => {
    loaded = undefined;
    throw error;
  });
  return loaded;
}
