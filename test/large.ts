// Large libraries and documents, the sizes PDF's answers are measured
// with: 500 documents, 500 comments, a one-page poster of
// 150,000 characters, fifty replies of 1 KB.

import { PDFDocument, StandardFonts } from "pdf-lib";
import type { Library } from "../src/model.js";

/** A time `n` minutes into a November day. */
export const at = (n: number) => new Date(Date.UTC(2026, 10, 1) + n * 60_000).toISOString();

/** A library of `count` documents, the newest first, each with one version. */
export function manyDocuments(count: number, root = "/data"): Library {
  return {
    root,
    followsChecked: true,
    documents: Array.from({ length: count }, (_, index) => {
      const n = count - index;
      return {
        id: `d${String(n).padStart(4, "0")}`,
        title: `Report ${n}`,
        following: false,
        at: at(n),
        versions: [
          {
            n: 1,
            file: `documents/d${n}/v1.pdf`,
            at: at(n),
            author: "person" as const,
            pages: 3,
            bytes: 1000,
            sha256: String(n),
          },
        ],
        seen: 1,
      };
    }),
    comments: [],
  };
}

/** One document with `count` open comments of the person's, one a page,
 * each about `bytes` long, the document handed to an agent. */
export function manyComments(count: number, bytes = 300, root = "/data"): Library {
  const library = manyDocuments(1, root);
  const [document] = library.documents;
  if (!document) throw new Error("No document");
  return {
    ...library,
    documents: [
      {
        ...document,
        versions: document.versions.map((version) => ({ ...version, pages: count })),
        handoff: { at: at(2) },
      },
    ],
    comments: Array.from({ length: count }, (_, index) => ({
      id: `c${String(index + 1).padStart(4, "0")}`,
      document: document.id,
      version: 1,
      anchor: { kind: "page" as const, page: index + 1 },
      body: `Comment ${index + 1}: ${"x".repeat(bytes)}`,
      author: "person" as const,
      at: at(3 + index),
      status: "open" as const,
      replies: [],
    })),
  };
}

/** A one-page poster whose page says about `chars` characters, in lines
 * of 500 set small enough that all of them are on the page. */
export async function poster(chars: number): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage([612, 792]);
  const words = "The reading circles meet twice a week in the library hall, all year. ";
  const count = Math.ceil(chars / 500);
  for (let index = 0; index < count; index++)
    page.drawText(`${index} ${words.repeat(8)}`.slice(0, 499), {
      x: 10,
      y: 780 - index * 2.4,
      size: 2,
      font,
    });
  return pdf.save();
}

/** The text bytes of an agent's answer, as it reads it. */
export const textBytes = (answer: { content: readonly { type: string; text?: string }[] }) =>
  answer.content.reduce(
    (sum, part) =>
      sum + (part.type === "text" ? new TextEncoder().encode(part.text ?? "").length : 0),
    0,
  );
