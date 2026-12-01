// What a document says of itself to whoever holds it (`describe`): its title,
// and one line of the version it is at and whether an agent has it.
import { GLUON_LIMITS } from "@matter/sdk";
import { handoffLine, type PdfDocument, UNTITLED } from "./model.js";

/** `text` as one line of a gluon: control characters and line breaks as
 * spaces, cut to the limit Matter holds it to; `empty` when nothing is left. */
const line = (text: string, max: number, empty: string) =>
  Array.from(text.replace(/\s|\p{Cc}/gu, " ").trim())
    .slice(0, max)
    .join("") || empty;

/** "v3", or "v3 · Handed to Matter" while an agent has it; none before a
 * first version is read. */
const statusOf = (document: Readonly<PdfDocument>) => {
  const latest = document.versions.at(-1);
  if (!latest) return undefined;
  const words = [`v${latest.n}`, ...(document.handoff ? [handoffLine(document.handoff)] : [])];
  return line(words.join(" · "), GLUON_LIMITS.status, `v${latest.n}`);
};

export const described = (document: Readonly<PdfDocument>) => {
  const status = statusOf(document);
  return {
    title: line(document.title, GLUON_LIMITS.title, UNTITLED),
    ...(status ? { status } : {}),
  };
};
