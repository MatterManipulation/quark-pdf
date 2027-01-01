import { type RefObject, useEffect, useEffectEvent, useLayoutEffect, useState } from "react";
import type { Loaded } from "./assets.js";
import { useAsset } from "./assets.js";
import { loadPdf, type PDFDocumentProxy, pageSizes } from "./pdfjs.js";

/** Whether `element` is within `margin` pixels of what `root` shows: a page
 * is drawn only near where the person reads. */
export function useNear(
  element: RefObject<HTMLElement | null>,
  root: RefObject<HTMLElement | null>,
  margin = 1200,
): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const target = element.current;
    if (!target) return;
    const observer = new IntersectionObserver(
      // Come and gone between two reports, it is in one of them twice: as it is now, last.
      (entries) => setNear(Boolean(entries.at(-1)?.isIntersecting)),
      {
        root: root.current,
        rootMargin: `${margin}px 0px`,
      },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [element, root, margin]);
  return near;
}

/** Whether `near` has held for `ms()` milliseconds, as it was asked when it
 * began, until it no longer does. */
export function useStayed(near: boolean, ms: () => number): boolean {
  const [stayed, setStayed] = useState(false);
  const wait = useEffectEvent(ms);
  useEffect(() => {
    const timer = near ? setTimeout(() => setStayed(true), wait()) : undefined;
    return () => {
      clearTimeout(timer);
      setStayed(false);
    };
  }, [near]);
  return stayed;
}

/** How wide `element` is, once it has been measured: until then, undefined,
 * so nothing is laid out (or scrolled to) at a width it doesn't have. It is
 * measured before the first paint, then again whenever it changes; while it
 * isn't shown (a window minimized, say) it keeps the width it last had. */
export function useWidth(element: RefObject<HTMLElement | null>): number | undefined {
  const [width, setWidth] = useState<number>();
  useLayoutEffect(() => {
    const target = element.current;
    if (!target) return;
    const measured = (value: number) => {
      if (value > 0) setWidth(Math.round(value));
    };
    measured(target.clientWidth);
    const observer = new ResizeObserver(([entry]) => {
      if (entry) measured(entry.contentRect.width);
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, [element]);
  return width;
}

export interface LoadedPdf {
  pdf: PDFDocumentProxy;
  sizes: { width: number; height: number }[];
}

/** The PDF at `url`, `length` bytes long, and its pages' sizes, once read; or
 * why it couldn't be. What was read for another link stays as `last` until
 * this one is read. */
export function usePdf(url: string | undefined, length = 0): Loaded<LoadedPdf> {
  return useAsset(url, async (link) => {
    const pdf = await loadPdf(link, length);
    return { pdf, sizes: await pageSizes(pdf) };
  });
}
