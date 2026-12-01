/** A page's text as compared: whitespace collapsed, so reflowed spacing alone
 * is no change. */
export const comparable = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * The pages of `after` (numbered from 1) whose text isn't in `before`, in
 * order: pages the two share are matched as the longest common sequence, so a
 * page inserted near the start marks that page alone, not every page after it.
 */
export function changedPages(before: readonly string[], after: readonly string[]): number[] {
  const a = before.map(comparable);
  const b = after.map(comparable);
  // The longest common sequence of a[i..] and b[j..], at i * width + j.
  const width = b.length + 1;
  const lengths = new Uint32Array((a.length + 1) * width);
  const length = (i: number, j: number) => lengths[i * width + j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      lengths[i * width + j] =
        a[i] === b[j] ? length(i + 1, j + 1) + 1 : Math.max(length(i + 1, j), length(i, j + 1));
  const kept = new Set<number>();
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      kept.add(j);
      i++;
      j++;
    } else if (length(i + 1, j) >= length(i, j + 1)) i++;
    else j++;
  }
  return b.flatMap((_, index) => (kept.has(index) ? [] : [index + 1]));
}
