/** The longest first line an outline gives a page, in characters. */
const STARTS_MOST = 80;

const linesOf = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
/** A line as it repeats from page to page: its numbers (a page's own) set aside. */
const running = (line: string) => line.replace(/\d+/g, "#");

/** Each page's first line and how long its text is: what a long document's
 * read answers first, so an agent asks for only the pages it needs. A header
 * or footer on most pages isn't a page's first line, wherever the PDF puts it. */
export function outlineOf(texts: readonly string[]) {
  const pagesWith = new Map<string, number>();
  for (const text of texts)
    for (const line of new Set(linesOf(text).map(running)))
      pagesWith.set(line, (pagesWith.get(line) ?? 0) + 1);
  const repeats = (line: string) =>
    texts.length >= 3 && (pagesWith.get(running(line)) ?? 0) > texts.length / 2;
  return texts.map((text, index) => {
    const lines = linesOf(text);
    const first = lines.find((line) => !repeats(line)) ?? lines[0] ?? "";
    return {
      page: index + 1,
      starts: first.length > STARTS_MOST ? `${first.slice(0, STARTS_MOST)}…` : first,
      chars: text.length,
    };
  });
}
