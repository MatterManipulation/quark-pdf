import { type RefObject, useCallback, useEffect, useRef } from "react";
import { boxesOf, type Comment, pageOf } from "../src/model.js";
import { around } from "./marks.js";

/** How many screens away a place still slides into view. Farther, it is gone to
 * at once: sliding there would draw every page on the way first. */
const SLIDES = 2;

/** Scrolling `desk`'s pages to a page, or to a thread on one: at once once
 * they are `drawn`, or as soon as they are (a thread on another version is
 * read on that version). A page asked for by the window's place (an agent
 * opening the window at it) is scrolled to once. */
export function useScrolling(
  desk: RefObject<HTMLDivElement | null>,
  gutter: number,
  drawn: boolean,
  askedPage: number | undefined,
) {
  const scrollAfterLoad = useRef<Readonly<Comment> | number>(undefined);
  /** Brings a page into view: its top, or a place on it (a fraction of its
   * height) a third of the way down, where the eye rests. */
  const scrollTo = useCallback(
    (page: number, y?: number) => {
      const element = desk.current?.querySelector<HTMLElement>(
        `.pdf-page[data-side="current"][data-page="${page}"]`,
      );
      const scroller = desk.current;
      if (!element || !scroller) return;
      const top = Math.max(
        0,
        y === undefined
          ? element.offsetTop - gutter
          : element.offsetTop + y * element.offsetHeight - scroller.clientHeight / 3,
      );
      const far = Math.abs(top - scroller.scrollTop) > SLIDES * scroller.clientHeight;
      scroller.scrollTo({ top, behavior: far ? "instant" : "smooth" });
    },
    [desk, gutter],
  );
  const scrollToComment = useCallback(
    (comment: Readonly<Comment>) => {
      const page = pageOf(comment.anchor);
      if (page !== undefined) scrollTo(page, around(boxesOf(comment.anchor))?.y ?? 0);
    },
    [scrollTo],
  );
  // A thread on another version is read on that version, once it is drawn.
  useEffect(() => {
    const target = scrollAfterLoad.current;
    if (target === undefined || !drawn) return;
    scrollAfterLoad.current = undefined;
    requestAnimationFrame(() =>
      typeof target === "number" ? scrollTo(target) : scrollToComment(target),
    );
  }, [drawn, scrollTo, scrollToComment]);

  // A page asked for (an agent opening the window at it) is scrolled to once drawn.
  const scrolledFor = useRef<number>(undefined);
  useEffect(() => {
    if (askedPage === undefined || scrolledFor.current === askedPage) return;
    scrolledFor.current = askedPage;
    if (drawn) requestAnimationFrame(() => scrollTo(askedPage));
    else scrollAfterLoad.current = askedPage;
  }, [askedPage, drawn, scrollTo]);

  const scrollOnceDrawn = useCallback((target: Readonly<Comment> | number) => {
    scrollAfterLoad.current = target;
  }, []);
  return { scrollTo, scrollToComment, scrollOnceDrawn };
}
