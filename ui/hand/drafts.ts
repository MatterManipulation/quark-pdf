import { useReducer } from "react";
import type { Anchor } from "../../src/model.js";

/** What words are about: a version, and for a comment the place on its page. */
interface About {
  readonly version?: number;
  readonly anchor?: Anchor;
}
interface Begun extends About {
  readonly words: string;
}

/** What is begun in the hand and not sent, by what it is written for. It outlasts the sheet and
 * the page it is written in, which Back takes away; sent or cancelled, it goes. */
const begun = new Map<string, Begun>();

export const begunAt = (key: string): Begun | undefined => begun.get(key);

/** The words begun at `key`, if any, are about another place from now on. */
export function moveBegun(key: string, about: About): void {
  const kept = begun.get(key);
  if (kept) begun.set(key, { ...about, words: kept.words });
}

/** The words begun at `key`, about `about`, and how to write them: none lets them go. */
export function useDraft(
  key: string,
  about: About = {},
): readonly [words: string, write: (words: string) => void] {
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const write = (words: string) => {
    if (words) begun.set(key, { ...about, words });
    else begun.delete(key);
    redraw();
  };
  return [begun.get(key)?.words ?? "", write];
}

export const commentKey = (doc: string) => `comment/${doc}`;
