import { type RefObject, useCallback, useEffect, useState } from "react";
import type { Box } from "../src/model.js";
import { selectionOn } from "./marks.js";

/** Text the person selected on a page, as a comment would quote it. */
export interface Selected {
  page: number;
  quote: string;
  boxes: Box[];
}

/** The text selected on one page of `desk`'s current version, `of`: a
 * selection made with the pointer or grown with Shift and the arrows, kept to
 * the page it started on, and gone once the selection is empty, in another
 * window, or `of` is another version: what was selected there isn't this
 * one's to quote. With `held`, one made as a phone makes it, by holding a word
 * and dragging its handles, which no pointer says, is followed as it grows. */
export function useSelection(desk: RefObject<HTMLDivElement | null>, of: string, held = false) {
  const [made, setMade] = useState<{ readonly of: string; readonly selected: Selected }>();
  const setSelection = useCallback(
    (selected: Selected | undefined) => setMade(selected && { of, selected }),
    [of],
  );
  const readSelection = useCallback(() => {
    const chosen = window.getSelection();
    if (!chosen || chosen.isCollapsed || !chosen.rangeCount) return setSelection(undefined);
    const range = chosen.getRangeAt(0);
    const pageOfNode = (node: Node | null) =>
      (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>(
        '.pdf-page[data-side="current"][data-selectable]',
      ) ?? undefined;
    const page = pageOfNode(range.startContainer);
    if (!page || !desk.current?.contains(page)) return setSelection(undefined);
    // A selection running on past its page keeps to the page it started on.
    let within = range;
    if (pageOfNode(range.endContainer) !== page) {
      within = range.cloneRange();
      const text = page.querySelector(".textLayer");
      if (text) within.setEndAfter(text.lastChild ?? text);
    }
    const found = selectionOn(within, page);
    setSelection(found ? { page: Number(page.dataset.page), ...found } : undefined);
  }, [desk, setSelection]);
  // A selection made with the pointer, or grown with Shift and the arrows.
  useEffect(() => {
    const scroller = desk.current;
    if (!scroller) return;
    const released = () => requestAnimationFrame(readSelection);
    const keyed = (event: KeyboardEvent) => {
      if (event.shiftKey) readSelection();
    };
    scroller.addEventListener("pointerup", released);
    scroller.addEventListener("keyup", keyed);
    return () => {
      scroller.removeEventListener("pointerup", released);
      scroller.removeEventListener("keyup", keyed);
    };
  }, [desk, readSelection]);
  useEffect(() => {
    // Every window shares one selection: once it's empty, or in another window, ours is gone.
    const cleared = () => {
      const chosen = window.getSelection();
      if (!chosen || chosen.isCollapsed || !desk.current?.contains(chosen.anchorNode))
        setSelection(undefined);
      else if (held) readSelection();
    };
    window.document.addEventListener("selectionchange", cleared);
    return () => window.document.removeEventListener("selectionchange", cleared);
  }, [desk, setSelection, held, readSelection]);

  return [made?.of === of ? made.selected : undefined, setSelection] as const;
}
