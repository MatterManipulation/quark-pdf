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

/** Hyphens and quote marks: a PDF or a quote may have them in a word, or not. */
const MARK = "[\\u00ad\\-‐-―'\"‘-‟]";
const LOOSE_MARK = new RegExp(`(?<!\\d)${MARK}|${MARK}(?!\\d)`, "g");
/** Scripts written without spaces, where one means nothing. */
const UNSPACED = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Thai}]/u;

/** What a page may have between two characters that are next to each other in
 * a word. A space would find "there" in "the resulting", so only a hyphen's
 * line end is passed over; a number has nothing in it that wasn't asked for. */
function between(before: string, after: string): string {
  if (UNSPACED.test(before) || UNSPACED.test(after)) return `(?:\\s|${MARK})*`;
  return /^\d\d$/.test(before + after) ? "" : `(?:${MARK}+(?:\\s*\\n\\s*)?)?`;
}

/** A word to find, in any case: anywhere, and as a whole word. */
interface Word {
  part: RegExp;
  whole: RegExp;
}

/** Each word of `find` as a page may have it. A number isn't found inside a
 * longer one. */
const wordsOf = (find: string): Word[] =>
  find
    .split(/\s+/)
    .map((word) => [...word.replace(LOOSE_MARK, "")])
    .filter((chars) => chars.length > 0)
    .map((chars) => {
      const pattern = chars
        .map((char, index) => {
          const own = new RegExp(MARK).test(char)
            ? MARK
            : char.replace(/[\\^$.*+?()[\]{}|/]/, "\\$&");
          return (index ? between(chars[index - 1] ?? "", char) : "") + own;
        })
        .join("");
      const start = /\d/.test(chars[0] ?? "") ? "(?<!\\d)" : "";
      const end = /\d/.test(chars.at(-1) ?? "") ? "(?!\\d)" : "";
      return {
        part: new RegExp(start + pattern + end, "giu"),
        whole: new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${pattern}(?![\\p{L}\\p{M}\\p{N}])`, "giu"),
      };
    });

/** Where `text`, which has all of `words`, has them nearest each other. */
function nearest(text: string, words: readonly RegExp[]) {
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
  return { ...best, together: best.end - best.start <= TOGETHER };
}

/** The passage of `text`, which has all of `words`, where they are nearest
 * each other: as whole words where it has them, unless only parts are near. */
function passageOf(text: string, words: readonly Word[]): string {
  const whole = nearest(
    text,
    words.map((word) => (text.search(word.whole) >= 0 ? word.whole : word.part)),
  );
  const near = whole.together
    ? whole
    : nearest(
        text,
        words.map((word) => word.part),
      );
  const { start, end, together } = near.together ? near : whole;
  // Never half a surrogate pair at either edge.
  const part = (from: number, to: number) => {
    const shown = text
      .slice(Math.max(0, from), to)
      .replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, "");
    return `${from > 0 ? "…" : ""}${shown.replace(/\s+/g, " ").trim()}${to < text.length ? "…" : ""}`;
  };
  return together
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
    (page) => words.length > 0 && words.every((word) => textOf(page).search(word.part) >= 0),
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
