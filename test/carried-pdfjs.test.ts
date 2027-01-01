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
  const carried = quark.files.map((file) => basename(file));
  expect(asked).toEqual([...carried, ...carried]);
});
