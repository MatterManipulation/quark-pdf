import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { boxesOf, type Comment, pageOf } from "../src/model.js";
import { around } from "./marks.js";

const CURRENT = '.pdf-page[data-side="current"]';

/** The last page on `desk` that starts at or above `y`: they are in order down
 * it, those of the version before too where they are over this one's (`stacked`). */
export function pageAt(desk: HTMLElement, y: number, stacked: boolean): HTMLElement | undefined {
  const pages = desk.querySelectorAll<HTMLElement>(stacked ? ".pdf-page" : CURRENT);
  let [first, last] = [0, pages.length - 1];
  while (first < last) {
    const middle = Math.ceil((first + last) / 2);
    if ((pages[middle]?.offsetTop ?? 0) <= y) first = middle;
    else last = middle - 1;
  }
  return pages[first];
}

/** Keeps the place the person reads at the top of `desk` as its pages are laid
 * out anew: zoomed, fitted to another width, or with the version before beside
 * them. Called where they are drawn, so it sees each layout as it is made.
 * A page of the version before, read where it is over this one's (`stacked`),
 * leaves its place to that one as it goes. */
export function useKeptPlace(desk: RefObject<HTMLElement | null>, stacked: boolean) {
  /** The page at the top, as it was laid out, and how far down it the top is:
   * a share of the page, which grows with it, then pixels: the room after it, less the head. */
  const place = useRef<{
    page: HTMLElement;
    top: number;
    height: number;
    share: number;
    past: number;
  }>(undefined);
  useEffect(() => {
    const scroller = desk.current;
    if (!scroller) return;
    const read = () => {
      place.current = undefined;
      // At the very top it stays there, with what is above the first page in view.
      if (scroller.scrollTop <= 0) return;
      // In the hand the first line seen is under the head, whose room the desk names.
      const over = Number.parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0;
      const line = scroller.scrollTop + over;
      const page = pageAt(scroller, line, stacked);
      if (!page) return;
      const { offsetTop: top, offsetHeight: height } = page;
      const down = line - top;
      const within = Math.min(height, Math.max(0, down));
      place.current = { page, top, height, share: within / height, past: down - within - over };
    };
    read();
    scroller.addEventListener("scroll", read, { passive: true });
    return () => scroller.removeEventListener("scroll", read);
  }, [desk, stacked]);
  useLayoutEffect(() => {
    const was = place.current;
    if (!was || !desk.current) return;
    const page = was.page.isConnected
      ? was.page
      : desk.current.querySelector<HTMLElement>(`${CURRENT}[data-page="${was.page.dataset.page}"]`);
    if (!page) return;
    const { offsetTop: top, offsetHeight: height } = page;
    if (!height || (top === was.top && height === was.height)) return;
    place.current = { ...was, page, top, height };
    desk.current.scrollTop = top + was.share * height + was.past;
  });
}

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
      // In the hand a page's top is under the head, whose room the desk names.
      const over = Number.parseFloat(getComputedStyle(scroller).scrollPaddingTop) || gutter;
      const top = Math.max(
        0,
        y === undefined
          ? element.offsetTop - over
          : element.offsetTop + y * element.offsetHeight - scroller.clientHeight / 3,
      );
      // Sliding more than two screens would draw every page on the way first.
      const far = Math.abs(top - scroller.scrollTop) > 2 * scroller.clientHeight;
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
