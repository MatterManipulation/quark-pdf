import { type RefObject, useEffect, useState } from "react";

/** The page read on `desk`, followed as it scrolls: the first at the top, the
 * last at the end, however many are in sight. Undefined until they are there. */
export function usePageRead(desk: RefObject<HTMLElement | null>, drawn: boolean) {
  const [read, setRead] = useState<number>();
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
