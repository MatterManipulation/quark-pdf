import { basename } from "node:path";
import { build } from "esbuild";
import { afterEach, expect, test, vi } from "vitest";
import quark from "../quark.json" with { type: "json" };
import { pdfjs } from "../ui/carried-pdfjs.js";

afterEach(() => vi.unstubAllGlobals());

test("the window's code, which Matter loads with PDF closed, holds nothing of pdf.js", async () => {
  const { metafile } = await build({
    entryPoints: ["ui/index.tsx"],
    bundle: true,
    format: "esm",
    write: false,
    outdir: "out",
    metafile: true,
    external: ["@matter/*", "react", "react-dom", "effect"],
  });
  expect(Object.keys(metafile.inputs)).toContain("ui/carried-pdfjs.ts");
  expect(Object.keys(metafile.inputs).filter((file) => file.includes("pdfjs-dist"))).toEqual([]);
});

test("pdf.js lost with the connection is asked for again, from the files the package carries", async () => {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(basename(new URL(url).pathname));
    throw new TypeError("Failed to fetch");
  });
  await expect(pdfjs()).rejects.toThrow("Failed to fetch");
  await expect(pdfjs()).rejects.toThrow("Failed to fetch");
  const carried = quark.files.filter((file) => file.endsWith(".mjs")).map((file) => basename(file));
  expect(asked).toEqual([...carried, ...carried]);
});

/** Stand-ins for the files: as pdf.js does, its worker looks for the worker's
 * module on the page before it starts a real one. */
const files: Record<string, string> = {
  "pdf.min.mjs": `export const GlobalWorkerOptions = {};
    export class PDFWorker {
      parses = globalThis.pdfjsWorker?.WorkerMessageHandler ? "on the page's thread" : "in a Worker";
    }`,
  "pdf.worker.min.mjs": "export const WorkerMessageHandler = {};",
};

// An iPhone's page is at matter-phone://matter, an Android phone's at https://matter.localhost.
test.each([
  { protocol: "matter-phone:", parses: "on the page's thread" },
  { protocol: "app:", parses: "in a Worker" },
  { protocol: "https:", parses: "in a Worker" },
])("with the files at $protocol, PDFs are parsed $parses", async (page) => {
  vi.resetModules();
  const carried = await import("../ui/carried-pdfjs.js");
  vi.stubGlobal("pdfjsWorker", undefined);
  vi.stubGlobal("fetch", async () => new Response());
  vi.stubGlobal(
    "URL",
    class extends URL {
      override get protocol() {
        return page.protocol;
      }
      override get href() {
        return `data:text/javascript,${encodeURIComponent(files[basename(this.pathname)] ?? "")}`;
      }
    },
  );
  expect((await carried.pdfjs()).worker).toEqual({ parses: page.parses });
});
