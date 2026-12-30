import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";

/** The page read on `desk`, followed as it scrolls: the first at the top, the
 * last at the end, however many are in sight. Undefined until they are there.
 * Laid out anew, from another version, beside one or at another width, the
 * pages have the same place of the same page at the top. */
export function usePageRead(
  desk: RefObject<HTMLElement | null>,
  drawn: boolean,
  { pdf, before, width }: { pdf?: unknown; before?: unknown; width?: number | undefined } = {},
) {
  const [read, setRead] = useState<number>();
  /** What is at the top of the screen: a page, and how far down it, by its height. */
  const place = useRef<{ readonly page: number; readonly down: number }>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: it runs as the pages are laid out anew
  useLayoutEffect(() => {
    const scroller = desk.current;
    const was = place.current;
    if (!scroller || !was || scroller.scrollTop === 0) return;
    const pages = pagesOf(scroller);
    const page = pages[Math.min(was.page, pages.length) - 1];
    if (!page) return;
    const { top, height } = page.getBoundingClientRect();
    scroller.scrollTop += top + was.down * height - scroller.getBoundingClientRect().top;
  }, [pdf, before, width]);
  useEffect(() => {
    const scroller = desk.current;
    if (!scroller || !drawn) return;
    let frame = 0;
    const look = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const view = scroller.getBoundingClientRect();
        const rest = scroller.scrollHeight - scroller.clientHeight;
        // The eye's line goes down the screen as the pages go by.
        const line = view.top + view.height * (rest > 0 ? scroller.scrollTop / rest : 0);
        const pages = pagesOf(scroller);
        const first = pages.find((page) => page.getBoundingClientRect().bottom > view.top);
        if (first) {
          const { top, height } = first.getBoundingClientRect();
          place.current = {
            page: Number(first.dataset.page),
            down: height ? (view.top - top) / height : 0,
          };
        }
        const at = pages.findLast((page) => page.getBoundingClientRect().top <= line) ?? pages[0];
        if (at) setRead(Number(at.dataset.page));
      });
    };
    look();
    scroller.addEventListener("scroll", look, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", look);
    };
  }, [desk, drawn]);
  return read;
}

const pagesOf = (scroller: HTMLElement) => [
  ...scroller.querySelectorAll<HTMLElement>('.pdf-page[data-side="current"]'),
];
