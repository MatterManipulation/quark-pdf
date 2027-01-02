import type { Box } from "./model.js";
import { repairText } from "./text.js";

/** One run of text on a page, as the PDF places it: what it says, and the box
 * it covers, in fractions of the page. */
export interface TextRun {
  str: string;
  box: Box;
}

/** The forms of a character a quote may be typed in: a ligature as its
 * letters, curly quotes and dashes as plain ones. */
const foldChar = (char: string) =>
  repairText(char)
    .normalize("NFKC")
    .replace(/[‘’‚‛′]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[‐‑‒–—―−]/g, "-");

/** Text with each character folded on its own, so an accent a PDF places
 * apart stays apart; plain ones are themselves, which keeps a long PDF quick. */
const fold = (text: string) => text.replace(/\P{ASCII}/gu, foldChar);

/** The text of the runs with every space taken out, and for each of its
 * characters, the run and the place in it that it came from. Spaces are
 * unreliable in a PDF (a word may be placed apart with none between), so a
 * quote is matched without them. */
function searchable(runs: readonly TextRun[]) {
  let text = "";
  const from: { run: number; offset: number }[] = [];
  runs.forEach((run, index) => {
    for (let offset = 0; offset < run.str.length; offset++)
      for (const char of fold(run.str[offset] ?? ""))
        if (!/\s/.test(char)) {
          text += char;
          from.push({ run: index, offset });
        }
  });
  return { text, from };
}

/** A character's usual width in a proportional face, in ems, near enough to
 * place a quote inside a run: the PDF gives only the width of the whole run. */
function widthOf(char: string): number {
  if (/\s/.test(char)) return 0.28;
  if (/[iljI|!.,:;'`]/.test(char)) return 0.26;
  if (/[frt()[\]{}/\\\-"]/.test(char)) return 0.36;
  if (/[mw]/.test(char)) return 0.82;
  if (/[MW%@]/.test(char)) return 0.9;
  if (/[A-Z]/.test(char)) return 0.68;
  return 0.54;
}

/** Text as a quote is matched against it: folded, without its spaces. */
export const squeeze = (text: string) => fold(text).replace(/\s+/g, "");

/** Every place `needle` starts in `haystack`. */
function starts(haystack: string, needle: string): number[] {
  const found: number[] = [];
  for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + 1))
    found.push(at);
  return found;
}

export interface QuoteMatch {
  /** Where the quote is, one box per line. */
  boxes: Box[];
  /** How many times the page says it: more than one, and an occurrence picks which. */
  occurrences: number;
}

/**
 * Where on a page `quote` is, as boxes over its lines, matched without spaces
 * and, failing that, without case; `occurrence` (from 1) picks one of several.
 * Undefined when the page doesn't say it.
 */
export function findQuote(
  runs: readonly TextRun[],
  quote: string,
  occurrence = 1,
): QuoteMatch | undefined {
  const { text, from } = searchable(runs);
  const needle = squeeze(quote);
  if (!needle) return undefined;
  let found = starts(text, needle);
  if (!found.length) found = starts(text.toLowerCase(), needle.toLowerCase());
  const start = found[occurrence - 1];
  if (start === undefined) return undefined;
  // Within each run the quote covers, the share of its width from its first
  // character to its last: proportional, as near as a run's glyphs allow.
  const spans = new Map<number, { first: number; last: number }>();
  for (const { run, offset } of from.slice(start, start + needle.length)) {
    const span = spans.get(run);
    if (!span) spans.set(run, { first: offset, last: offset });
    else span.last = Math.max(span.last, offset);
  }
  const boxes = [...spans].flatMap(([index, { first, last }]) => {
    const run = runs[index];
    if (!run?.str.length) return [];
    // How far along the run each character starts, by its glyph's usual width.
    const widths = [...run.str].map(widthOf);
    const total = widths.reduce((sum, width) => sum + width, 0) || 1;
    const before = widths.slice(0, first).reduce((sum, width) => sum + width, 0);
    const within = widths.slice(first, last + 1).reduce((sum, width) => sum + width, 0);
    return [
      { ...run.box, x: run.box.x + (run.box.w * before) / total, w: (run.box.w * within) / total },
    ];
  });
  return { boxes: mergeLines(boxes), occurrences: found.length };
}

/** Boxes on one line, side by side, as one box: a highlight drawn over a
 * line rather than over each of its runs. */
export function mergeLines(boxes: readonly Box[]): Box[] {
  const sorted = [...boxes].sort((a, b) => a.y - b.y || a.x - b.x);
  const merged: Box[] = [];
  for (const box of sorted) {
    const last = merged.at(-1);
    const overlap = last ? Math.min(last.y + last.h, box.y + box.h) - Math.max(last.y, box.y) : 0;
    const sameLine = last && overlap > 0.5 * Math.min(last.h, box.h);
    const near = last && box.x <= last.x + last.w + 0.02 && box.x + box.w >= last.x - 0.02;
    if (last && sameLine && near) {
      const x = Math.min(last.x, box.x);
      const y = Math.min(last.y, box.y);
      last.w = Math.max(last.x + last.w, box.x + box.w) - x;
      last.h = Math.max(last.y + last.h, box.y + box.h) - y;
      last.x = x;
      last.y = y;
    } else merged.push({ ...box });
  }
  return merged;
}

/** The text inside `area` on a page: the runs whose middle is in it, in the
 * page's order, a line at a time. What an agent searches its source for when
 * the person marked an area rather than quoting. */
export function textIn(runs: readonly TextRun[], area: Box): string {
  const inside = ({ x, y, w, h }: Box) =>
    x + w / 2 >= area.x &&
    x + w / 2 <= area.x + area.w &&
    y + h / 2 >= area.y &&
    y + h / 2 <= area.y + area.h;
  let text = "";
  let last: Box | undefined;
  for (const run of runs) {
    if (!inside(run.box)) continue;
    if (last) {
      const newLine = Math.abs(run.box.y - last.y) > Math.min(run.box.h, last.h) / 2;
      // Words a PDF places apart with no space between them.
      const apart = run.box.x - (last.x + last.w) > 0.002;
      text += newLine ? "\n" : apart ? " " : "";
    }
    text += run.str;
    last = run.box;
  }
  return text
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n")
    .slice(0, 4000);
}
