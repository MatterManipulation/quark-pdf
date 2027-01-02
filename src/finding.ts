// Finding words in a version's text: which pages have them, and where. Words
// and pages are folded alike and matched as plain strings, in time that grows
// with the page alone: a pattern loose enough for how PDFs break words can
// take forever on the wrong page.
import { RANGE_MOST, rangeOf } from "./ranges.js";

/** The most pages a find shows a passage of; it names the others. */
const PASSAGES_MOST = 30;
/** How much of a page is shown either side of a word, in characters. */
const AROUND = 100;

/** Quote marks and hyphens in a row, a hyphen with its line end. */
const MARKS = /(?:['"‘-‟]|[\u00ad\-‐-―]\s*)+/g;
const MARKS_OR_SPACES = new RegExp(`${MARKS.source}|\\s+`, "g");
/** Scripts written without spaces, where one means nothing. */
const UNSPACED = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Thai}]/u;
/** Korean, whose lines end inside words with no hyphen. */
const KOREAN = /\p{scx=Hangul}/u;
const LETTER = /[\p{L}\p{M}\p{N}]/u;
const DIGITS = /^\d\d$/;

/** `text` with accents joined to their letters, and the shapes some PDFs store
 * for Arabic and Persian letters as the letters. */
const plain = (text: string) =>
  text
    .normalize("NFC")
    .replace(/[\ufb50-\ufdff\ufe70-\ufefc]/g, (shape) => shape.normalize("NFKC"));

/** What is left of a gap between two characters: a "-" in numbers, or 20–21
 * would be 2021; no mark elsewhere, as a PDF or an agent may have it or not;
 * and the space, or "there" would be in "the resulting", but where it means
 * nothing. */
function leftOf(gap: string, sides: string): string {
  if (gap.trimStart() === gap) return DIGITS.test(sides) ? "-" : "";
  return UNSPACED.test(sides) || (gap.includes("\n") && KOREAN.test(sides)) ? "" : gap;
}

/** `text` as words are matched in it, in one case and without what `leftOf`
 * leaves out, and where in `text` a place in that is. */
function fold(text: string) {
  const cuts: { from: number; by: number }[] = [];
  let by = 0;
  // Each letter keeps its length, so that only gaps move a place.
  const lower = text
    .replaceAll("İ", "i")
    .toLowerCase()
    .replace(/[ſςµ]/g, (form) => form.toUpperCase().toLowerCase());
  // Spaces stay as they are on a page in neither kind of script: most pages.
  const gaps = UNSPACED.test(text) || KOREAN.test(text) ? MARKS_OR_SPACES : MARKS;
  const said = lower.replace(gaps, (gap: string, at: number) => {
    const left = leftOf(gap, lower.charAt(at - 1) + lower.charAt(at + gap.length));
    if (left.length < gap.length) {
      const from = at - by + left.length;
      by += gap.length - left.length;
      cuts.push({ from, by });
    }
    return left;
  });
  return { said, placeOf: (at: number) => at + (cuts.findLast(({ from }) => from <= at)?.by ?? 0) };
}

/** Each place `word` is in `said`, and whether as a whole word. A number isn't
 * in a longer one. */
function* placesOf(said: string, word: string) {
  for (let at = said.indexOf(word); at >= 0; at = said.indexOf(word, at + 1)) {
    const before = said.charAt(at - 1);
    const after = said.charAt(at + word.length);
    if (DIGITS.test(before + word.charAt(0)) || DIGITS.test(word.slice(-1) + after)) continue;
    yield { at, whole: !LETTER.test(before) && !LETTER.test(after) };
  }
}

/** Whether `places` has one from a place to another, asked from first to last. */
function within(places: readonly number[]) {
  let next = 0;
  return (from: number, to: number) => {
    while ((places[next] ?? to) < from) next++;
    return (places[next] ?? to + 1) <= to;
  };
}

/** What `text` says around the first of `words`, where most of the others are
 * too, and whole rather than inside longer ones. */
function passageOf(text: string, words: readonly string[]): string {
  const { said, placeOf } = fold(text);
  const places = words.map((word) => [...placesOf(said, word)]);
  const near = places.flatMap((each, index) => {
    const room = Math.max(0, AROUND - (words[index] ?? "").length);
    return [each, each.filter(({ whole }) => whole)].map((some) => ({
      room,
      has: within(some.map(({ at }) => at)),
    }));
  });
  let best = { at: 0, has: -1 };
  for (const { at } of places[0] ?? []) {
    const has = near.filter((each) => each.has(at - AROUND, at + each.room)).length;
    if (has > best.has) best = { at, has };
  }
  const start = placeOf(best.at);
  const end = placeOf(best.at + (words[0] ?? "").length - 1) + 1;
  const passage = text
    .slice(Math.max(0, start - AROUND), Math.max(end, start + AROUND))
    // Never half a surrogate pair at either edge.
    .replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, "");
  return `…${passage.replace(/\s+/g, " ").trim()}…`;
}

/** Those of `pages` whose text has every word of `find`: the first with their
 * passages, the others by number. */
export function findIn(texts: readonly string[], pages: readonly number[], find: string) {
  const asked = plain(find).split(/\s+/);
  const words = [...new Set(asked.map((word) => fold(word).said))].filter(Boolean);
  const textOf = (page: number) => plain(texts[page - 1] ?? "");
  const has = (page: number) => {
    const { said } = fold(textOf(page));
    return words.every((word) => !placesOf(said, word).next().done);
  };
  const hits = words.length ? pages.filter(has) : [];
  const others = hits.slice(PASSAGES_MOST);
  const range = rangeOf(others);
  const blank = pages.filter((page) => !textOf(page).trim()).length;
  return {
    found: hits
      .slice(0, PASSAGES_MOST)
      .map((page) => ({ page, passage: passageOf(textOf(page), words) })),
    ...(others.length
      ? {
          more: `${others.length} more pages have them${
            range.length <= RANGE_MOST
              ? `: ${range}. Give some as \`pages\`, or more words.`
              : `: go on with \`pages\` "${others[0]}-${pages.at(-1)}", or give more words.`
          }`,
        }
      : {}),
    searched: words.length
      ? `${pages.length} pages, ${blank ? `${blank} with no text to find: matter_pdf_look shows them` : "each with text"}.`
      : "Nothing: `find` has only marks, and no word to find.",
  };
}
