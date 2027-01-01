// Real pdf.js with its optional Node canvas, rather than jsdom's canvas stub.
import { pathToFileURL } from "node:url";
import { createCanvas, DOMMatrix, ImageData, loadImage, Path2D } from "@napi-rs/canvas";
import { PDFDocument, PDFName, rgb } from "pdf-lib";
import { afterEach, expect, test, vi } from "vitest";
import quark from "../quark.json" with { type: "json" };

// The files the package carries, as they are; Node runs the worker's here.
vi.mock("../ui/carried-pdfjs.js", () => ({
  pdfjs: async () => {
    const [library = "", worker] = quark.files.map((file) => pathToFileURL(file).href);
    const pdfjs = await import(library);
    pdfjs.GlobalWorkerOptions.workerSrc = worker;
    return pdfjs;
  },
}));
afterEach(() => vi.unstubAllGlobals());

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
      drawPages("file:///pages.pdf", [1, 2], 32, stop.signal),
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
