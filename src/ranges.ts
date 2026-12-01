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
