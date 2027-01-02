// @vitest-environment jsdom
// Two fingers on the pages, and one at their left edge, which is Matter's for Back.
import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { PageEdge } from "../ui/hand/PageEdge.js";
import { pinchedTo, usePinch } from "../ui/hand/pinch.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

test("a pinch stops at the width fitted and at five times it", () => {
  expect(pinchedTo(0.6, 2, 0.6)).toBe(1.2);
  expect(pinchedTo(0.6, 20, 0.6)).toBe(3);
  expect(pinchedTo(1.2, 0.2, 0.6)).toBe("fit");
  expect(pinchedTo(0.6, 1.01, 0.6)).toBe("fit");
});

test("the pages follow two fingers as a picture, and are laid out once they lift", async () => {
  const zoomed: (number | "fit")[] = [];
  function Desk() {
    const ref = useRef<HTMLDivElement>(null);
    usePinch(ref, true, { scale: 1, fit: 1, zoom: (to) => zoomed.push(to) });
    return (
      <div ref={ref}>
        <div className="pdf-pages">
          <div className="pdf-page" />
        </div>
      </div>
    );
  }
  await act(async () => root.render(<Desk />));
  const scroller = host.firstElementChild;
  const pages = host.querySelector<HTMLElement>(".pdf-pages");
  const fingers = (type: string, apart: number, count = 2) =>
    act(async () => {
      const touches = [
        { clientX: 100 - apart / 2, clientY: 100 },
        { clientX: 100 + apart / 2, clientY: 100 },
      ].slice(0, count);
      scroller?.dispatchEvent(
        Object.assign(new Event(type, { bubbles: true, cancelable: true }), { touches }),
      );
    });
  await fingers("touchstart", 50);
  await fingers("touchmove", 100);
  expect(pages?.style.transform).toBe("translate(-100px, -100px) scale(2)");
  expect(zoomed).toEqual([]);
  await fingers("touchend", 0, 1);
  expect(zoomed).toEqual([2]);
  // Fitted, there is nothing smaller to see: the pages stay as wide as the screen.
  await fingers("touchstart", 100);
  await fingers("touchmove", 40);
  expect(pages?.style.transform).toMatch(/ scale\(1\)$/);
});

/** The pages with the edge beside them, as a document has them. */
async function edged() {
  function Desk() {
    const ref = useRef<HTMLDivElement>(null);
    usePinch(ref, true, { scale: 1, fit: 1, zoom: () => {} });
    return (
      <div>
        <div ref={ref} className="pdf-desk">
          <div className="pdf-pages">
            <div className="pdf-page" />
          </div>
        </div>
        <PageEdge desk={ref} />
      </div>
    );
  }
  await act(async () => root.render(<Desk />));
  const found = <T extends HTMLElement>(at: string) => {
    const one = host.querySelector<T>(at);
    if (!one) throw new Error(`no ${at}`);
    return one;
  };
  return { desk: found(".pdf-desk"), pages: found(".pdf-pages"), edge: found(".pdf-edge") };
}
/** A finger's event on `on`, the first one's or another's. */
const finger = (on: Element, type: string, clientX: number, clientY: number, pointerId = 1) =>
  act(async () => {
    const at = { bubbles: true, cancelable: true, buttons: 1, clientX, clientY };
    const about = { pointerId, pointerType: "touch", isPrimary: pointerId === 1 };
    on.dispatchEvent(Object.assign(new MouseEvent(type, at), about));
  });
const touch = (on: Element, type: string, ...xs: readonly number[]) =>
  act(async () => {
    const touches = xs.map((clientX) => ({ clientX, clientY: 100 }));
    on.dispatchEvent(
      Object.assign(new Event(type, { bubbles: true, cancelable: true }), { touches }),
    );
  });

test("a pinch with a finger at the edge is a pinch, and Back hears no finger move until all are up", async () => {
  const { desk, pages, edge } = await edged();
  const heard = vi.fn();
  document.addEventListener("pointermove", heard);
  await touch(edge, "touchstart", 10);
  await finger(edge, "pointermove", 11, 100);
  expect(heard).toHaveBeenCalledTimes(1);
  await touch(desk, "touchstart", 10, 110);
  // The one at the edge alone moves.
  await finger(edge, "pointermove", 60, 100);
  await touch(edge, "touchmove", 60, 110);
  expect(pages.style.transform).toMatch(/ scale\(1\)$/);
  await touch(edge, "touchmove", -90, 110);
  expect(pages.style.transform).toMatch(/ scale\(2\)$/);
  await touch(desk, "touchend", 60);
  await finger(edge, "pointermove", 90, 100);
  expect(heard).toHaveBeenCalledTimes(1);
  await touch(edge, "touchend");
  await touch(edge, "touchstart", 10);
  await finger(edge, "pointermove", 20, 100);
  expect(heard).toHaveBeenCalledTimes(2);
  document.removeEventListener("pointermove", heard);
});

test("a finger down the edge scrolls the pages, and one across it doesn't", async () => {
  const { desk, edge } = await edged();
  desk.scrollTop = 500;
  await finger(edge, "pointerdown", 10, 300);
  await finger(edge, "pointermove", 40, 305);
  expect(desk.scrollTop).toBe(500);
  await finger(edge, "pointerdown", 10, 300);
  await finger(edge, "pointermove", 12, 290);
  await finger(edge, "pointermove", 14, 250);
  expect(desk.scrollTop).toBe(540);
});

test("a tap at the edge is given to what it covers, and lets selected words go", async () => {
  const { desk, edge } = await edged();
  desk.append("Words");
  window.getSelection()?.selectAllChildren(desk);
  const heard: string[] = [];
  for (const type of ["pointerdown", "click"])
    desk.addEventListener(type, (event) => {
      const { clientX, clientY } = event as MouseEvent;
      heard.push(`${type} ${clientX},${clientY}`);
    });
  document.elementsFromPoint = () => [edge, desk];
  vi.stubGlobal("PointerEvent", MouseEvent);
  await finger(edge, "pointerdown", 12, 90);
  expect(heard).toEqual([]);
  await finger(edge, "click", 12, 90);
  expect(heard).toEqual(["pointerdown 12,90", "click 12,90"]);
  expect(window.getSelection()?.isCollapsed).toBe(true);
  Reflect.deleteProperty(document, "elementsFromPoint");
});
