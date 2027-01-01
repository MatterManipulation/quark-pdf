/** The longest range an agent gives, in characters. */
export const RANGE_MOST = 200;

/** The pages a range such as "2-4, 7" names, of `count`, in order, each once;
 * undefined when it names none of them or isn't a range. */
export function pagesIn(range: string, count: number): number[] | undefined {
  const pages = new Set<number>();
  for (const part of range.split(",")) {
    const match = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(part);
    if (!match) return undefined;
    const from = Number(match[1]);
    const to = match[2] === undefined ? from : Number(match[2]);
    for (
      let page = Math.max(1, Math.min(from, to));
      page <= Math.min(count, Math.max(from, to));
      page++
    )
      pages.add(page);
  }
  return pages.size ? [...pages].sort((a, b) => a - b) : undefined;
}

/** `pages`, in order, as a range `pagesIn` reads, such as "2-4, 7". */
export function rangeOf(pages: readonly number[]): string {
  const runs: { first: number; last: number }[] = [];
  for (const page of pages) {
    const run = runs.at(-1);
    if (run && page === run.last + 1) run.last = page;
    else runs.push({ first: page, last: page });
  }
  return runs.map(({ first, last }) => (first === last ? first : `${first}-${last}`)).join(", ");
}
