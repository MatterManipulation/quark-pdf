// @vitest-environment jsdom
import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Pages } from "../ui/Pages.js";
import type { PDFDocumentProxy } from "../ui/pdfjs.js";
import { useZoom } from "../ui/zoom.js";

vi.mock("pdfjs-dist", () => ({ PDFDataRangeTransport: class {}, TextLayer: class {} }));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

/** Ten pages, some tall, some wide and short, as a PDF with plates in it has. */
const sizes = Array.from({ length: 10 }, (_, index) =>
  index % 3 === 1 ? { width: 1224, height: 400 } : { width: 612, height: 792 },
);
const pdf = { pdf: {} as PDFDocumentProxy, sizes };
/** The version before's fifth page is taller than this one's. */
const earlier = {
  n: 1,
  pdf: {
    pdf: {} as PDFDocumentProxy,
    sizes: sizes.map((size, index) => (index === 4 ? { width: 612, height: 1000 } : size)),
  },
};

const GUTTER = 28;
function Desk({ fit, compare = false }: { fit: number; compare?: boolean }) {
  const desk = useRef<HTMLDivElement>(null);
  const { scale, zoomTo } = useZoom(fit);
  return (
    <>
      <div ref={desk} className="pdf-desk">
        <Pages
          current={{ n: 2, pdf }}
          before={compare ? earlier : undefined}
          scale={scale}
          gutter={GUTTER}
          root={desk}
          selectable
          changed={new Set()}
          active={() => false}
          onCanvas={() => undefined}
          marks={() => null}
        />
      </div>
      <button type="button" onClick={() => zoomTo(1)}>
        Zoom in
      </button>
      <button type="button" onClick={() => zoomTo(-1)}>
        Zoom out
      </button>
      <button type="button" onClick={() => zoomTo("fit")}>
        Fit
      </button>
    </>
  );
}

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  // jsdom lays nothing out: pages are as tall as they are styled, one row under
  // another, with room between them that doesn't grow.
  const styled = (page: Element | null | undefined) =>
    page instanceof HTMLElement ? Number.parseFloat(page.style.height) || 0 : 0;
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return styled(this);
  });
  vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    const rows = [
      ...(this.parentElement?.querySelectorAll<HTMLElement>('[data-side="current"]') ?? []),
    ];
    return rows
      .slice(0, rows.indexOf(this))
      .reduce(
        (top, page) =>
          top +
          32 +
          Math.max(
            styled(page),
            styled(
              page.parentElement?.querySelector(
                `[data-side="before"][data-page="${page.dataset.page}"]`,
              ),
            ),
          ),
        // Comparing, each side's version is named above its pages.
        GUTTER + (this.closest("[data-compare]") ? 32 : 0),
      );
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const desk = () => host.querySelector(".pdf-desk") as HTMLDivElement;
/** Where the person is: the page at the top, and how far down it. */
const place = () => {
  const pages = [...desk().querySelectorAll<HTMLElement>('[data-side="current"]')];
  const page = pages.findLast((each) => each.offsetTop <= desk().scrollTop) ?? pages[0];
  if (!page) throw new Error("No pages");
  return {
    page: Number(page.dataset.page),
    share: Number(((desk().scrollTop - page.offsetTop) / page.offsetHeight).toFixed(6)),
  };
};
const readOn = (page: number, share: number) =>
  act(async () => {
    const at = desk().querySelector(`[data-side="current"][data-page="${page}"]`) as HTMLElement;
    desk().scrollTop = at.offsetTop + share * at.offsetHeight;
    desk().dispatchEvent(new Event("scroll"));
  });
const press = (name: string) =>
  act(async () =>
    [...host.querySelectorAll("button")].find((each) => each.textContent === name)?.click(),
  );
const show = (fit: number, compare = false) =>
  act(async () => root.render(<Desk fit={fit} compare={compare} />));

test.each([2, 5, 8, 10])(
  "the place read on page %i stays as its pages are zoomed, fitted or compared",
  async (page) => {
    await show(1.6);
    await readOn(page, 0.25);
    const read = place();
    expect(read).toEqual({ page, share: 0.25 });
    await press("Zoom out");
    await press("Zoom out");
    expect(place()).toEqual(read);
    await press("Zoom in");
    expect(place()).toEqual(read);
    await press("Fit");
    expect(place()).toEqual(read);
    // The sidebar or the window takes some of the width.
    await show(1.1);
    expect(place()).toEqual(read);
    // The version before comes beside it, at half the scale, and goes.
    await show(0.5, true);
    expect(place()).toEqual(read);
    await show(1.1);
    expect(place()).toEqual(read);
  },
);

test("the first page's top, and its room above, stay at the top as it is zoomed or compared", async () => {
  await show(1.6);
  await press("Zoom out");
  await press("Fit");
  expect(desk().scrollTop).toBe(0);
  await show(0.5, true);
  expect(desk().scrollTop).toBe(0);
});
