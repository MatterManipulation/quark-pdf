// Finding words in a version's text: which pages have them, and where.
import { rangeOf } from "./ranges.js";

/** The most pages a find shows a passage of; it names the others. */
const PASSAGES_MOST = 30;
/** How much of a page is shown either side of a word, in characters. */
const AROUND = 120;

/** Hyphens and quote marks, which a PDF or an agent may have in a word, or not. */
const MARK = "[\\u00ad\\-‐-―'\"‘-‟]";
/** One of them, or a hyphen and its line end. Never a space alone, or "there"
 * would be in "the resulting". */
const BREAK = `(?:${MARK}|[\\u00ad\\-‐‑]\\s*)?`;
/** Scripts written without spaces, where one means nothing. */
const UNSPACED = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Thai}]/u;
/** Korean, whose lines end inside words with no hyphen. */
const KOREAN = /\p{scx=Hangul}/u;
/** Not inside a number: 7 isn't in 17. */
const NUMBER_EDGE = "(?!(?<=\\d)\\d)";
const LETTER = "[\\p{L}\\p{M}\\p{N}]";

/** `text` with accents joined to their letters, and the shapes some PDFs store
 * for Arabic and Persian letters as the letters. */
const plain = (text: string) =>
  text
    .normalize("NFC")
    .replace(/[\ufb50-\ufdff\ufe70-\ufefc]/g, (shape) => shape.normalize("NFKC"));

/** What a page may have between two characters of a word. */
function between(pair: string): string {
  if (/^\d\d$/.test(pair)) return "";
  if (UNSPACED.test(pair)) return "\\s*";
  return KOREAN.test(pair) ? "(?:\\s*\\n\\s*)?" : BREAK;
}

/** A word as a page may have it, in any case: anywhere, and as a whole word.
 * A "-" in it is any mark. */
function wordOf(word: string) {
  const chars = [...word];
  const spelled = chars
    .map((char, index) =>
      char === "-"
        ? BREAK
        : (index ? between(`${chars[index - 1]}${char}`) : "") +
          char.replace(/[\\^$.*+?()[\]{}|/]/, "\\$&"),
    )
    .join("");
  return {
    part: new RegExp(NUMBER_EDGE + spelled + NUMBER_EDGE, "giu"),
    whole: new RegExp(`(?<!${LETTER})${spelled}(?!${LETTER})`, "giu"),
  };
}

/** What `text` says around the first of `words`, where most of the others are
 * too, and whole rather than inside longer ones. */
function passageOf(text: string, words: readonly ReturnType<typeof wordOf>[]): string {
  let best = { passage: "", has: 0 };
  for (const { index } of words[0] ? text.matchAll(words[0].part) : []) {
    const shown = text.slice(Math.max(0, index - AROUND), index + AROUND);
    const has = words.reduce(
      (sum, { part, whole }) =>
        sum + Number(shown.search(part) >= 0) + Number(shown.search(whole) >= 0),
      0,
    );
    if (has > best.has) best = { passage: shown, has };
  }
  // Never half a surrogate pair at either edge.
  const passage = best.passage.replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, "");
  return `…${passage.replace(/\s+/g, " ").trim()}…`;
}

/** Those of `pages` whose text has every word of `find`: the first with their
 * passages, the others by number. */
export function findIn(texts: readonly string[], pages: readonly number[], find: string) {
  const words = plain(find)
    .replace(new RegExp(`${MARK}+`, "g"), "-")
    .split(/\s+/)
    .filter((word) => word !== "" && word !== "-")
    .map(wordOf);
  const plains = texts.map(plain);
  const textOf = (page: number) => plains[page - 1] ?? "";
  const hits = pages.filter(
    (page) => words.length > 0 && words.every(({ part }) => textOf(page).search(part) >= 0),
  );
  const others = hits.slice(PASSAGES_MOST);
  const blank = pages.filter((page) => !textOf(page).trim()).length;
  return {
    found: hits
      .slice(0, PASSAGES_MOST)
      .map((page) => ({ page, passage: passageOf(textOf(page), words) })),
    ...(others.length
      ? {
          more: `${others.length} more pages have them: ${rangeOf(others)}. Give some as \`pages\`, or more words.`,
        }
      : {}),
    searched: `${pages.length} pages, ${blank ? `${blank} with no text to find: matter_pdf_look shows them` : "each with text"}.`,
  };
}
