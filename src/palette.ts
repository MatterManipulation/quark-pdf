// What Matter's palette finds of PDF's library: each document, newest first,
// with Compare where it has a version before. Titles and places only, never
// what a document says. Open a PDF… is a command (src/service.ts).
import { basename, dirname, sep } from "node:path";
import type { PaletteEntry } from "@matter/sdk";
import { Palette } from "@matter/sdk/backend";
import { views } from "../ui/views.js";
import { type Library, newestFirst, UNTITLED } from "./model.js";

// Matter accepts at most 160 characters in palette detail.
export const DETAIL_CHARS = 160;

/** A folder as the person reads it: their home as ~, the end kept when too long. */
function folderOf(source: string, home: string): string {
  const folder = dirname(source);
  const shown =
    folder === home || folder.startsWith(home + sep) ? `~${folder.slice(home.length)}` : folder;
  const line = shown.replace(/\s+/g, " ").trim();
  return line.length <= DETAIL_CHARS ? line : `…${line.slice(-(DETAIL_CHARS - 1))}`;
}

/** Each document, the newest first: that order is their priority. */
export function paletteOf(library: Library, home: string): PaletteEntry[] {
  const documents = newestFirst(library.documents);
  return [
    ...documents.map(
      (document): PaletteEntry => ({
        id: document.id,
        title: document.title.trim() || UNTITLED,
        kind: "PDF",
        ...(document.source
          ? { detail: folderOf(document.source, home), keywords: [basename(document.source)] }
          : {}),
        target: Palette.open(views.review, { id: document.id }),
        ...(document.versions.length > 1
          ? {
              actions: [
                {
                  id: "compare",
                  title: "Compare with the version before",
                  target: Palette.open(views.review, { id: document.id, compare: true }),
                },
              ],
            }
          : {}),
      }),
    ),
  ];
}
