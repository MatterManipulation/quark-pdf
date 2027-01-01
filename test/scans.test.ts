// Real pdf.js and its decoders, as quark.json carries them.
import fs from "node:fs/promises";
import { basename } from "node:path";
import { pathToFileURL } from "node:url";
import { createCanvas, DOMMatrix, ImageData, loadImage, Path2D } from "@napi-rs/canvas";
import { PDFDocument, PDFName } from "pdf-lib";
import { afterEach, expect, test, vi } from "vitest";
import quark from "../quark.json" with { type: "json" };
import { drawPages, loadPdf } from "../ui/pdfjs.js";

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
  vi.restoreAllMocks();
});

/** A square, its left half black and its right half white, in each format. */
const SCANS = {
  JPXDecode: {
    bytes:
      "/0//UQApAAAAAAAQAAAAEAAAAAAAAAAAAAAAEAAAABAAAAAAAAAAAAABBwEB/1IADAAAAAEAAAQEAAH/XAAEQED/kAAKAAAAAACuAAH/k9+FOhFQUxkKrq56Cr6l9h+AAAADCQl+HxgAAAAAwjWH2P0U4R9ymiPuU0R9ymiPuU0R9ymiPuU0R9ymiPuU0R9ymiPuU0R9ymiPuU0R9ymiPuU0R9ymiPuU0R9ymiPuU0R9ymiPuU0R9ymiPuU0R9ymiPuU0R9ymiPuU0R9ymiPuU0R9ymiPuU0R9ymiPuU0R9ymiPuU0R9ymiPuU0R/3//2Q==",
    image: { BitsPerComponent: 8 },
  },
  CCITTFaxDecode: {
    bytes: "Mxf////wAQAQ",
    image: { BitsPerComponent: 1, DecodeParms: { K: -1, Columns: 16, Rows: 16, BlackIs1: true } },
  },
};

test.each(Object.entries(SCANS))("a scan saved as %s is drawn", async (filter, scan) => {
  for (const [name, value] of Object.entries({ DOMMatrix, ImageData, Path2D }))
    vi.stubGlobal(name, value);
  vi.stubGlobal("document", { createElement: () => createCanvas(1, 1) });
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([16, 16]);
  const image = pdf.context.stream(Buffer.from(scan.bytes, "base64"), {
    Type: "XObject",
    Subtype: "Image",
    Width: 16,
    Height: 16,
    ColorSpace: "DeviceGray",
    Filter: filter,
    ...scan.image,
  });
  page.node.setXObject(PDFName.of("Scan"), pdf.context.register(image));
  page.node.addContentStream(
    pdf.context.register(pdf.context.stream("q 16 0 0 16 0 0 cm /Scan Do Q")),
  );
  const bytes = await pdf.save();
  // Matter serves what quark.json carries under ./files/, beside the window's code.
  const files = pathToFileURL("ui/files/").href;
  const read = fs.readFile;
  const decoder = async (path: string) => {
    const carried = quark.files.find((file) => path === files + basename(file));
    if (!carried) throw new Error(`${path} isn't carried`);
    // Another PDF, open until now, is closed while the scan waits for its decoder.
    await other.loadingTask.destroy();
    return read(carried);
  };
  // pdf.js reads a decoder itself, or has an open document's page read it: with fs in Node.
  vi.spyOn(fs, "readFile").mockImplementation(decoder as typeof read);
  vi.stubGlobal(
    "fetch",
    async (url: string) =>
      new Response(new Uint8Array(url.startsWith(files) ? await decoder(url) : bytes)),
  );
  const other = await loadPdf(`file:///other-${filter}.pdf`, bytes.length);
  const [drawing = ""] = await drawPages(
    "file:///scan.pdf",
    undefined,
    [1],
    16,
    new AbortController().signal,
  );
  const context = createCanvas(16, 16).getContext("2d");
  context.drawImage(await loadImage(Buffer.from(drawing, "base64")), 0, 0);
  const at = (x: number) => context.getImageData(x, 8, 1, 1).data[0];
  expect([at(4), at(12)]).toEqual([0, 255]);
});
