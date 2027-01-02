import { type RefObject, useEffect, useState } from "react";
import { pageAt } from "../scrolling.js";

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
        const { scrollTop, scrollHeight, clientHeight } = scroller;
        const rest = scrollHeight - clientHeight;
        // The eye's line goes down the screen as the pages go by.
        const line = scrollTop + clientHeight * (rest > 0 ? scrollTop / rest : 0);
        const at = pageAt(scroller, line, true);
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
