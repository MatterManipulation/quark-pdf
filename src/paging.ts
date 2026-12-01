// Pages of what grows: documents and threads. A page goes on from an item
// the answer before named, by its id, and is sized so a common library or
// review is one answer.

/** The UTF-8 bytes of `value` as JSON, as an answer carries it. */
export const jsonBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

/** The items from `start` as answered, at most `most` and within `room`
 * UTF-8 bytes as JSON, and the index of the first left for the next page,
 * if any. A first item too large for the page alone is `cut` to it. */
export function pageFrom<T, A>(
  items: readonly T[],
  start: number,
  {
    most,
    room,
    answer,
    cut,
  }: {
    readonly most: number;
    readonly room: number;
    readonly answer: (item: T) => A;
    readonly cut?: (item: T, room: number) => A;
  },
): { readonly page: A[]; readonly rest?: number } {
  const page: A[] = [];
  let spent = 0;
  for (let index = start; index < items.length; index++) {
    if (page.length === most) return { page, rest: index };
    const item = items[index] as T;
    let answered = answer(item);
    let bytes = jsonBytes(answered) + 1;
    if (spent + bytes > room) {
      if (page.length > 0) return { page, rest: index };
      if (cut) {
        answered = cut(item, room);
        bytes = jsonBytes(answered) + 1;
      }
    }
    spent += bytes;
    page.push(answered);
  }
  return { page };
}

/** Where the next page starts, for an answer: nothing when this one is the last. */
export const goOn = <T>(
  items: readonly T[],
  rest: number | undefined,
  idOf: (item: T) => string,
) =>
  rest === undefined ? {} : { continueFrom: idOf(items[rest] as T), more: items.length - rest };

/** As much of `text` as fits `room` UTF-8 bytes as JSON, cut at its last line
 * end within it, or its last space when it has none. */
export function cutText(text: string, room: number): string {
  let low = 0;
  let high = text.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (jsonBytes(text.slice(0, middle)) <= room) low = middle;
    else high = middle - 1;
  }
  const fits = text.slice(0, low);
  const line = fits.lastIndexOf("\n");
  if (line > 0) return fits.slice(0, line);
  const space = fits.lastIndexOf(" ");
  if (space > 0) return fits.slice(0, space);
  // Never half a surrogate pair.
  return /[\uD800-\uDBFF]$/.test(fits) ? fits.slice(0, -1) : fits;
}
