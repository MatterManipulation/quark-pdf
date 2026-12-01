import { expect, test } from "vitest";
import type { Library } from "../src/model.js";
import { DETAIL_CHARS, paletteOf } from "../src/palette.js";

const version = (n: number, at: string) => ({
  n,
  file: `documents/d/v${n}.pdf`,
  at,
  author: "file" as const,
  pages: 1,
  bytes: 1,
  sha256: "0",
});
const document = (id: string, change: Partial<Library["documents"][number]> = {}) => ({
  id,
  title: id,
  following: true,
  at: "2026-11-03T10:00:00.000Z",
  versions: [version(1, "2026-11-03T10:00:00.000Z")],
  seen: 1,
  ...change,
});
const library = (documents: Library["documents"]): Library => ({
  root: "/data",
  followsChecked: true,
  documents,
  comments: [],
});

test("the palette lists each document newest first, at its folder, with Compare once it has a version before", () => {
  const entries = paletteOf(
    library([
      document("old", { title: "Q2 report", source: "/Users/me/papers/q2.pdf" }),
      document("new", {
        title: "Thesis draft",
        source: "/Users/me/papers/thesis/thesis.pdf",
        versions: [version(1, "2026-11-03T11:00:00.000Z"), version(2, "2026-11-03T12:00:00.000Z")],
      }),
      document("dropped", { title: "  " }),
    ]),
    "/Users/me",
  );
  expect(entries.map((entry) => [entry.id, entry.title, entry.detail])).toEqual([
    ["new", "Thesis draft", "~/papers/thesis"],
    ["old", "Q2 report", "~/papers"],
    ["dropped", "Untitled PDF", undefined],
  ]);
  expect(entries[0]).toMatchObject({
    kind: "PDF",
    keywords: ["thesis.pdf"],
    target: { kind: "place", view: "review", params: { id: "new" } },
    actions: [{ id: "compare", target: { params: { id: "new", compare: true } } }],
  });
  expect(entries[1]?.actions).toBeUndefined();
});

test("a folder too long for a row keeps its end, where the file is", () => {
  const [entry] = paletteOf(
    library([document("d", { source: `/elsewhere/${"folder/".repeat(40)}last/file.pdf` })]),
    "/Users/me",
  );
  expect(entry?.detail).toHaveLength(DETAIL_CHARS);
  expect(entry?.detail).toMatch(/^….*\/folder\/last$/);
});
