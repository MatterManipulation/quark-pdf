import { jsonBytes } from "./paging.js";

/** The longest first line an outline gives a page, in characters: the first
 * of these at which the whole outline fits its answer. */
const STARTS_MOST = [80, 40, 24, 18, 12];

const linesOf = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
/** A line as it repeats from page to page: its numbers (a page's own) set aside. */
const running = (line: string) => line.replace(/\d+/g, "#");

/** `line` to its first `most` characters, never half a surrogate pair. */
const startOf = (line: string, most: number) =>
  line.length > most ? `${line.slice(0, most).replace(/[\uD800-\uDBFF]$/, "")}…` : line;

/** A line a page, its number and its first line, within `room` UTF-8 bytes as
 * JSON: what a long document's read answers first, so an agent asks for only
 * the pages it needs. A header or footer on most pages isn't a page's first
 * line, wherever the PDF puts it. When the shortest lines of every page don't
 * fit, it lists one page in `every`, at the least the first. */
export function outlineOf(texts: readonly string[], room: number) {
  const pagesWith = new Map<string, number>();
  for (const text of texts)
    for (const line of new Set(linesOf(text).map(running)))
      pagesWith.set(line, (pagesWith.get(line) ?? 0) + 1);
  const repeats = (line: string) =>
    texts.length >= 3 && (pagesWith.get(running(line)) ?? 0) > texts.length / 2;
  const firsts = texts.map((text) => {
    const lines = linesOf(text);
    return lines.find((line) => !repeats(line)) ?? lines[0] ?? "(no text)";
  });
  for (let every = 1; ; every++)
    for (const most of STARTS_MOST) {
      const outline = firsts
        .flatMap((line, index) => (index % every ? [] : [`${index + 1}: ${startOf(line, most)}`]))
        .join("\n");
      if (jsonBytes(outline) <= room || every >= texts.length) return { outline, every };
    }
}
