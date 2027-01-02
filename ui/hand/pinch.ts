import {
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

/** The closest a pinch comes, in times the width fitted. */
const MOST = 5;
/** Less than this over the fitted width is the fitted width. */
const NEAR_FIT = 1.03;

interface Spot {
  readonly x: number;
  readonly y: number;
}

/** What is under the fingers: a page and where on it, by its size, so it is
 * found again however large the page is drawn. */
interface Under {
  readonly page: HTMLElement;
  readonly across: number;
  readonly down: number;
}

/** Where a pinch from `scale` that spread the fingers `by` leaves the pages:
 * fitted at the least, `MOST` times that at the most. */
export const pinchedTo = (scale: number, by: number, fit: number): number | "fit" => {
  const next = Math.min(scale * by, fit * MOST);
  return next < fit * NEAR_FIT ? "fit" : next;
};

/** Two fingers on `desk` move and zoom its pages: the drawing there follows
 * them, and once they lift, the pages are drawn sharp at that size with the
 * same place under them. Nothing is laid out or drawn while they move, which
 * is what it answers. They are heard on what holds `desk`, as one may be on
 * the edge beside it (`PageEdge`), and are no finger of Matter's Back. */
export function usePinch(
  desk: RefObject<HTMLElement | null>,
  enabled: boolean,
  { scale, fit, zoom }: { scale: number; fit: number; zoom(to: number | "fit"): void },
): boolean {
  const [pinching, setPinching] = useState(false);
  /** Where the place under the fingers goes, once the pages have their new size. */
  const landing = useRef<{ readonly under: Under; readonly at: Spot }>(undefined);
  const land = () => {
    const scroller = desk.current;
    const to = landing.current;
    landing.current = undefined;
    if (!scroller || !to) return;
    const pages = pagesOf(scroller);
    if (pages) {
      pages.style.transform = "";
      pages.style.willChange = "";
    }
    const view = scroller.getBoundingClientRect();
    const page = to.under.page.getBoundingClientRect();
    scroller.scrollLeft += page.left + to.under.across * page.width - view.left - to.at.x;
    scroller.scrollTop += page.top + to.under.down * page.height - view.top - to.at.y;
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: it runs as the pages take their new size
  useLayoutEffect(land, [scale]);
  const ended = useEffectEvent((by: number, under: Under, at: Spot) => {
    landing.current = { under, at };
    setPinching(false);
    const next = pinchedTo(scale, by, fit);
    if ((next === "fit" ? fit : next) === scale) land();
    else zoom(next);
  });
  /** How far the fingers can spread or close the pages from here: never narrower than fitted. */
  const within = useEffectEvent((by: number) =>
    Math.max(fit / scale, Math.min(by, (fit * MOST) / scale)),
  );

  useEffect(() => {
    const scroller = desk.current;
    const holder = scroller?.parentElement;
    if (!scroller || !holder || !enabled) return;
    /** Two fingers have been down, and not all are up. */
    let pinched = false;
    let from: { apart: number; at: Spot; scroll: Spot; under: Under } | undefined;
    let now = { by: 1, at: { x: 0, y: 0 } };
    const read = ({ touches }: TouchEvent) => {
      const [a, b] = [touches[0], touches[1]];
      if (!a || !b) return undefined;
      const view = scroller.getBoundingClientRect();
      return {
        apart: Math.max(1, Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY)),
        at: {
          x: (a.clientX + b.clientX) / 2 - view.left,
          y: (a.clientY + b.clientY) / 2 - view.top,
        },
      };
    };
    const start = (event: TouchEvent) => {
      if (event.touches.length === 1) pinched = false;
      const two = event.touches.length === 2 ? read(event) : undefined;
      if (!two) return;
      // Two fingers are never the page's own scroll or zoom.
      event.preventDefault();
      pinched = true;
      const under = pageUnder(scroller, two.at);
      if (!under) return;
      from = { ...two, under, scroll: { x: scroller.scrollLeft, y: scroller.scrollTop } };
      now = { by: 1, at: two.at };
      setPinching(true);
    };
    const move = (event: TouchEvent) => {
      const two = from && read(event);
      const pages = pagesOf(scroller);
      if (!from || !two || !pages) return;
      event.preventDefault();
      const by = within(two.apart / from.apart);
      now = { by, at: two.at };
      const x = two.at.x + from.scroll.x - (from.at.x + from.scroll.x) * by;
      const y = two.at.y + from.scroll.y - (from.at.y + from.scroll.y) * by;
      pages.style.willChange = "transform";
      pages.style.transform = `translate(${x}px, ${y}px) scale(${by})`;
    };
    const end = (event: TouchEvent) => {
      if (!from || event.touches.length > 1) return;
      const { under } = from;
      from = undefined;
      ended(now.by, under, now.at);
    };
    // Matter follows the first finger from the edge, and hears it on the document.
    const keep = (event: PointerEvent) => {
      if (pinched) event.stopPropagation();
    };
    holder.addEventListener("touchstart", start, { passive: false });
    holder.addEventListener("touchmove", move, { passive: false });
    holder.addEventListener("touchend", end);
    holder.addEventListener("touchcancel", end);
    holder.addEventListener("pointermove", keep);
    return () => {
      holder.removeEventListener("touchstart", start);
      holder.removeEventListener("touchmove", move);
      holder.removeEventListener("touchend", end);
      holder.removeEventListener("touchcancel", end);
      holder.removeEventListener("pointermove", keep);
    };
  }, [desk, enabled]);
  return pinching;
}

const pagesOf = (scroller: HTMLElement) => scroller.querySelector<HTMLElement>(".pdf-pages");

/** The page at `at`, or the one nearest above or below it, and where on it. */
function pageUnder(scroller: HTMLElement, at: Spot): Under | undefined {
  const view = scroller.getBoundingClientRect();
  const [x, y] = [view.left + at.x, view.top + at.y];
  let nearest: { page: HTMLElement; off: number } | undefined;
  for (const page of scroller.querySelectorAll<HTMLElement>(".pdf-page")) {
    const { top, bottom } = page.getBoundingClientRect();
    const off = Math.max(top - y, y - bottom, 0);
    if (!nearest || off < nearest.off) nearest = { page, off };
  }
  if (!nearest) return undefined;
  const { page } = nearest;
  const box = page.getBoundingClientRect();
  return { page, across: (x - box.left) / box.width, down: (y - box.top) / box.height };
}
