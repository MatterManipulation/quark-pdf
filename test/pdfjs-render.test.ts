// Real pdf.js with its optional Node canvas, rather than jsdom's canvas stub.
import { pathToFileURL } from "node:url";
import { createCanvas, DOMMatrix, ImageData, loadImage, Path2D } from "@napi-rs/canvas";
import { PDFDocument, PDFName, rgb, StandardFonts } from "pdf-lib";
import { afterEach, expect, test, vi } from "vitest";
import quark from "../quark.json" with { type: "json" };
import type { PDFDocumentProxy } from "../ui/pdfjs.js";

// The files the package carries, as they are; Node runs the worker's here.
vi.mock("../ui/carried-pdfjs.js", () => ({
  pdfjs: async () => {
    const [library = "", worker] = quark.files.map((file) => pathToFileURL(file).href);
    const pdfjs = await import(library);
    pdfjs.GlobalWorkerOptions.workerSrc = worker;
    return pdfjs;
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test("drawPages returns display pixels without animation frames or timers", async () => {
  vi.stubGlobal("DOMMatrix", DOMMatrix);
  vi.stubGlobal("ImageData", ImageData);
  vi.stubGlobal("Path2D", Path2D);
  const { drawPages } = await import("../ui/pdfjs.js");
  const pdf = await PDFDocument.create();
  for (const color of [rgb(1, 0, 0), rgb(0, 0, 1)])
    pdf.addPage([16, 16]).drawRectangle({ x: 0, y: 0, width: 16, height: 16, color });
  // A visible highlight with no Print flag must remain in the agent's picture.
  const appearance = pdf.context.register(
    pdf.context.flateStream("1 1 0 rg 0 0 8 8 re f", {
      Type: "XObject",
      Subtype: "Form",
      BBox: [0, 0, 8, 8],
      Resources: {},
    }),
  );
  const highlight = pdf.context.register(
    pdf.context.obj({
      Type: "Annot",
      Subtype: "Highlight",
      Rect: [4, 4, 12, 12],
      QuadPoints: [4, 12, 12, 12, 4, 4, 12, 4],
      F: 0,
      AP: { N: appearance },
    }),
  );
  pdf.getPages()[0]?.node.set(PDFName.of("Annots"), pdf.context.obj([highlight]));
  const bytes = await pdf.save();
  vi.stubGlobal("fetch", async () => new Response(new Uint8Array(bytes)));
  vi.stubGlobal("document", { createElement: () => createCanvas(1, 1) });
  let rejectFrame: (error: Error) => void = () => {};
  const frame = new Promise<never>((_, reject) => {
    rejectFrame = reject;
  });
  vi.stubGlobal("window", {
    requestAnimationFrame: () => {
      rejectFrame(new Error("Drawing waited for an animation frame."));
      return 0;
    },
    cancelAnimationFrame: () => {},
  });
  vi.stubGlobal("setTimeout", () => {
    throw new Error("Drawing waited for a timer.");
  });
  const stop = new AbortController();
  try {
    const images = await Promise.race([
      drawPages("file:///pages.pdf", undefined, [1, 2], 32, stop.signal),
      frame,
    ]);
    const pixels = [];
    for (const image of images) {
      const loaded = await loadImage(Buffer.from(image, "base64"));
      expect([loaded.width, loaded.height]).toEqual([32, 32]);
      const canvas = createCanvas(32, 32);
      const context = canvas.getContext("2d");
      context.drawImage(loaded, 0, 0);
      pixels.push([...context.getImageData(16, 16, 1, 1).data]);
    }
    expect(pixels).toEqual([
      [255, 255, 0, 255],
      [0, 0, 255, 255],
    ]);
  } finally {
    stop.abort();
  }
});

/** Each page's drawing is this long, so the PDF is read only where it is shown;
 * or `SCAN_BYTES`, as a scan's is, so it is read to its end. */
const PAGE_BYTES = 8_000_000;
const SCAN_BYTES = 600_000;

/** A PDF of four long pages, "Page 1" and so on, and its server: `up`, or
 * answering as Matter does while it can't be reached, or once it is removed. */
async function longVersion(pageBytes = PAGE_BYTES) {
  const made = await PDFDocument.create();
  const font = await made.embedFont(StandardFonts.Helvetica);
  for (let number = 1; number <= 4; number++) {
    const page = made.addPage([600 + number, 800]);
    page.node.setFontDictionary(PDFName.of("F"), font.ref);
    const drawing = Buffer.alloc(pageBytes, " ");
    drawing.write(`BT /F 20 Tf 50 700 Td (Page ${number}) Tj ET`);
    page.node.set(PDFName.of("Contents"), made.context.register(made.context.stream(drawing)));
  }
  const file = await made.save();
  const server = {
    is: "up" as "up" | "unreached" | "away" | "removed",
    length: file.length,
    asked: [] as { range: string | null; bytes: number }[],
  };
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    // pdf.js asks for standard fonts too, which the package doesn't carry.
    if (!url.endsWith(".pdf")) return new Response(null, { status: 404 });
    init?.signal?.throwIfAborted();
    const range = new Headers(init?.headers).get("range");
    const [begin = 0, end = file.length - 1] = (range?.slice(6).split("-") ?? []).map(Number);
    const bytes = file.slice(begin, end + 1);
    server.asked.push({ range, bytes: bytes.length });
    if (server.is === "unreached") throw new TypeError("Failed to fetch");
    if (server.is !== "up") return new Response(null, { status: server.is === "away" ? 502 : 404 });
    return new Response(bytes, { status: range ? 206 : 200 });
  });
  return server;
}

const textOf = async (pdf: PDFDocumentProxy, number: number) => {
  const { items } = await (await pdf.getPage(number)).getTextContent();
  return items.map((item) => ("str" in item ? item.str : "")).join("");
};

test("a long version is read only where it is shown, and a short one whole", async () => {
  const { loadPdf, pageSizes } = await import("../ui/pdfjs.js");
  const server = await longVersion();
  const pdf = await loadPdf("file:///long.pdf", server.length);
  expect((await pageSizes(pdf)).map(({ width }) => width)).toEqual([601, 602, 603, 604]);
  expect(await textOf(pdf, 3)).toBe("Page 3");
  expect(server.asked.every(({ range }) => range !== null)).toBe(true);
  expect(server.asked.reduce((sum, { bytes }) => sum + bytes, 0)).toBeLessThan(PAGE_BYTES * 2);
  server.asked = [];
  await loadPdf("file:///short.pdf", 1_000);
  expect(server.asked).toEqual([{ range: null, bytes: server.length }]);
});

test("the rest of an open version comes by itself, each part once, and outlives the connection", async () => {
  const { loadPdf } = await import("../ui/pdfjs.js");
  const server = await longVersion(SCAN_BYTES);
  const read = () => server.asked.reduce((sum, { bytes }) => sum + bytes, 0);
  const pdf = await loadPdf("file:///scan.pdf", server.length);
  await vi.waitFor(() => expect(read()).toBe(server.length));
  server.is = "unreached";
  expect(await textOf(pdf, 4)).toBe("Page 4");
  expect(read()).toBe(server.length);
});

test("a page of an open version comes once the connection is back", async () => {
  const { loadPdf } = await import("../ui/pdfjs.js");
  const server = await longVersion();
  /** When the server is asked in the next `seconds`, in seconds from now. */
  const askedAgainIn = async (seconds: number) => {
    const at: number[] = [];
    for (let second = 1; second <= seconds; second++) {
      const before = server.asked.length;
      await vi.advanceTimersByTimeAsync(1_000);
      if (server.asked.length > before) at.push(second);
    }
    return at;
  };
  for (const lost of ["unreached", "away"] as const) {
    server.is = "up";
    const pdf = await loadPdf(`file:///${lost}.pdf`, server.length);
    server.is = lost;
    server.asked = [];
    const text = textOf(pdf, 2);
    await vi.waitFor(() => expect(server.asked).not.toEqual([]));
    expect(await askedAgainIn(40), lost).toEqual([2, 6, 14, 24, 34]);
    server.is = "up";
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await text).toBe("Page 2");
    // The next one lost is asked again as soon as the first was.
    server.is = lost;
    server.asked = [];
    const next = textOf(pdf, 3);
    await vi.waitFor(() => expect(server.asked).not.toEqual([]));
    expect(await askedAgainIn(10), lost).toEqual([2, 6]);
    server.is = "up";
    await vi.advanceTimersByTimeAsync(4_000);
    expect(await next).toBe("Page 3");
  }
});

test("an open version whose file was removed is let go, and asks for nothing more", async () => {
  const { loadPdf } = await import("../ui/pdfjs.js");
  const server = await longVersion();
  const pdf = await loadPdf("file:///removed.pdf", server.length);
  server.is = "removed";
  server.asked = [];
  void textOf(pdf, 2).catch(() => undefined);
  await vi.waitFor(() => expect(server.asked).not.toEqual([]));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(server.asked).toHaveLength(1);
  expect(vi.getTimerCount()).toBe(0);
  await expect(textOf(pdf, 1)).rejects.toThrow();
  server.is = "up";
  expect(await textOf(await loadPdf("file:///removed.pdf", server.length), 2)).toBe("Page 2");
});

test("a version pushed out by newer ones while its connection is lost asks for nothing more", async () => {
  const { loadPdf } = await import("../ui/pdfjs.js");
  const server = await longVersion();
  const pdf = await loadPdf("file:///oldest.pdf", server.length);
  server.is = "unreached";
  server.asked = [];
  void textOf(pdf, 2).catch(() => undefined);
  await vi.waitFor(() => expect(server.asked).not.toEqual([]));
  server.is = "up";
  for (let n = 0; n < 8; n++) await loadPdf(`file:///newer/${n}.pdf`, 1_000);
  server.asked = [];
  await vi.advanceTimersByTimeAsync(60_000);
  expect(server.asked).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
});
