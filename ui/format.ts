/** Pages as a short list: "2", "2 and 5", "2, 5 and 7". */
export function pageList(pages: readonly number[]): string {
  if (pages.length <= 1) return pages.join("");
  return `${pages.slice(0, -1).join(", ")} and ${pages.at(-1)}`;
}
