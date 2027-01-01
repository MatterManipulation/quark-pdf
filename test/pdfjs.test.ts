// @vitest-environment jsdom
// Drawing an agent's pages: pdf.js stands in for itself at its edge, drawing
// onto each canvas the bytes it was given, as jsdom has no canvas to draw on.
import type { PDFDataRangeTransport } from "pdfjs-dist";
import { afterEach, expect, test, vi } from "vitest";
import { drawPages, loadPdf, thumbnail } from "../ui/pdfjs.js";

vi.mock("../ui/carried-pdfjs.js", () => ({
  pdfjs: async () => ({
    PDFDataRangeTransport: class {},
    getDocument: ({ data, range }: { data: Uint8Array; range?: PDFDataRangeTransport }) => ({
      // A document read by spans waits for its first, as pdf.js does, for good
      // if it never comes.
      promise: range
        ? waitingFor(range)
        : Promise.resolve({
            getPage: async () => ({
              getViewport: ({ scale }: { scale: number }) => ({
                width: 612 * scale,
                height: 792 * scale,
              }),
              render: ({ canvas }: { canvas: HTMLCanvasElement }) => {
                canvas.dataset.bytes = [...data].join("");
                return {
                  promise: Promise.resolve(),
                  _internalRenderTask: { _useRequestAnimationFrame: true },
                };
              },
            }),
          }),
      destroy: async () => undefined,
    }),
  }),
}));

const waitingFor = (range: PDFDataRangeTransport) => {
  range.requestDataRange(0, 65_536);
  return new Promise<never>(() => undefined);
};

HTMLCanvasElement.prototype.toDataURL = function (this: HTMLCanvasElement) {
  return `data:image/png;base64,${this.dataset.bytes}`;
};
afterEach(() => vi.unstubAllGlobals());

test("a draft rebuilt at the same path is drawn as it is now", async () => {
  const builds = [new Uint8Array([1]), new Uint8Array([2])];
  vi.stubGlobal("fetch", async () => new Response(builds.shift()));
  const url = "file:///work/draft.pdf";
  expect(await drawPages(url, undefined, [1], 800, new AbortController().signal)).toEqual(["1"]);
  expect(await drawPages(url, undefined, [1], 800, new AbortController().signal)).toEqual(["2"]);
});

test("a library's covers stay drawn, the sixty-four asked for last", async () => {
  const read: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    read.push(String(url));
    return new Response(new Uint8Array([1]));
  });
  const cover = (n: number) => thumbnail(`file:///library/${n}.pdf`, 1, 120);
  for (let n = 0; n < 64; n++) await cover(n);
  // Asked for again, the first is the newest: the sixty-fifth takes the second's place.
  await cover(0);
  await cover(64);
  expect(read).toHaveLength(65);
  await cover(0);
  expect(read).toHaveLength(65);
  await cover(1);
  expect(read).toHaveLength(66);
});

test("a version that can't be read as it opens fails, and is read anew the next time", async () => {
  const unreached = () => Promise.reject(new TypeError("Failed to fetch"));
  const away = async () => new Response(null, { status: 502 });
  const removed = async () => new Response(null, { status: 404 });
  for (const [name, answer] of Object.entries({ unreached, away, removed })) {
    const fetched = vi.fn(answer);
    vi.stubGlobal("fetch", fetched);
    const url = `file:///library/${name}.pdf`;
    await expect(loadPdf(url, 5_000_000), name).rejects.toThrow();
    await expect(loadPdf(url, 5_000_000), name).rejects.toThrow();
    await expect(thumbnail(url, 5_000_000, 120), name).rejects.toThrow();
    const { signal } = new AbortController();
    await expect(drawPages(url, 5_000_000, [1], 800, signal), name).rejects.toThrow();
    expect(fetched, name).toHaveBeenCalledTimes(4);
  }
});
