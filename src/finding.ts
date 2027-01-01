// Finding words in a version's text: which pages have them, and where.
import { pageFrom } from "./paging.js";
import { rangeOf } from "./ranges.js";

/** How much of a page is shown either side of the words, in characters. */
const AROUND = 80;
/** Words farther apart than this are shown where each end is, not all between. */
const TOGETHER = 300;
/** The most pages a find shows a passage of. */
const PASSAGES_MOST = 30;
/** The most pages it names beyond those, and the bytes each takes at most. */
const NAMED_MOST = 1000;
const NAMED_BYTES = 7;

/** What a PDF may put between a word's letters, and a quote may leave out:
 * spaces, line ends, hyphens and quote marks. */
const BETWEEN = "[\\s\\u00ad\\-‐-―'\"‘-‟]";

/** Each word of `find` as a page may have it, in any case. A number isn't
 * found inside a longer one. */
const wordsOf = (find: string) =>
  find
    .split(/\s+/)
    .map((word) => word.replace(new RegExp(BETWEEN, "g"), ""))
    .filter(Boolean)
    .map((word) => {
      const letters = [...word].map((char) => char.replace(/[\\^$.*+?()[\]{}|/]/, "\\$&"));
      const start = /^\d/.test(word) ? "(?<!\\d)" : "";
      const end = /\d$/.test(word) ? "(?!\\d)" : "";
      return new RegExp(start + letters.join(`${BETWEEN}*`) + end, "giu");
    });

/** The passage of `text`, which has all of `words`, where they are nearest
 * each other. */
function passageOf(text: string, words: readonly RegExp[]): string {
  const hits = words
    .flatMap((word, index) =>
      [...text.matchAll(word)].map((hit) => ({
        index,
        start: hit.index,
        end: hit.index + hit[0].length,
      })),
    )
    .sort((a, b) => a.start - b.start);
  const last = new Map<number, { start: number; end: number }>();
  let best = { start: 0, end: text.length };
  for (const hit of hits) {
    last.set(hit.index, hit);
    if (last.size < words.length) continue;
    const start = Math.min(...[...last.values()].map((each) => each.start));
    const end = Math.max(...[...last.values()].map((each) => each.end));
    if (end - start < best.end - best.start) best = { start, end };
  }
  // Never half a surrogate pair at either edge.
  const part = (from: number, to: number) => {
    const whole = text
      .slice(Math.max(0, from), to)
      .replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, "");
    return `${from > 0 ? "…" : ""}${whole.replace(/\s+/g, " ").trim()}${to < text.length ? "…" : ""}`;
  };
  const { start, end } = best;
  return end - start <= TOGETHER
    ? part(start - AROUND, end + AROUND)
    : `${part(start - AROUND, start + AROUND)} ${part(end - AROUND, end + AROUND)}`;
}

/** Those of `pages` whose text has every word of `find`, within `room` UTF-8
 * bytes as JSON: the first with their passages, the others by number. */
export function findIn(
  texts: readonly string[],
  pages: readonly number[],
  find: string,
  room: number,
) {
  const words = wordsOf(find);
  const textOf = (page: number) => texts[page - 1] ?? "";
  const hits = pages.filter(
    (page) => words.length > 0 && words.every((word) => textOf(page).search(word) >= 0),
  );
  const { page: found } = pageFrom(hits, 0, {
    most: PASSAGES_MOST,
    room: room - NAMED_MOST * NAMED_BYTES,
    answer: (page) => ({ page, passage: passageOf(textOf(page), words) }),
  });
  const others = hits.slice(found.length);
  const beyond = others[NAMED_MOST];
  const blank = pages.filter((page) => !textOf(page).trim()).length;
  return {
    found,
    ...(others.length
      ? {
          more: `Left out the passages of ${others.length} more pages that have them: ${rangeOf(others.slice(0, NAMED_MOST))}${beyond === undefined ? "" : `, and others from ${beyond} on`}. Give some of these as pages, or more words.`,
        }
      : {}),
    searched: `${pages.length} pages, ${blank ? `${blank} with no text to find: matter_pdf_look shows them` : "each with text"}.`,
  };
}
