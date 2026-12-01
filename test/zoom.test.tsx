// @vitest-environment jsdom
import { act, useRef } from "react";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { useZoom } from "../ui/zoom.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

/** Pages as tall as their scale makes them, scrolled by the person. jsdom
 * lays nothing out, so the desk's height follows the scale here. */
function Desk() {
  const desk = useRef<HTMLDivElement>(null);
  const { scale, zoomTo } = useZoom(desk, 1);
  return (
    <>
      <div ref={desk} data-scale={scale} />
      <button type="button" onClick={() => zoomTo(1)}>
        Zoom in
      </button>
      <button type="button" onClick={() => zoomTo("fit")}>
        Fit
      </button>
    </>
  );
}

test("fitting the width keeps the place the person was reading", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<Desk />));
    const desk = host.querySelector<HTMLDivElement>("[data-scale]");
    if (!desk) throw new Error("No desk");
    let top = 0;
    Object.defineProperties(desk, {
      scrollHeight: { get: () => 4000 * Number(desk.dataset.scale) },
      scrollTop: { get: () => top, set: (value: number) => (top = value) },
    });
    const press = (name: string) =>
      act(async () => {
        [...host.querySelectorAll("button")].find((each) => each.textContent === name)?.click();
        await new Promise(requestAnimationFrame);
      });
    await press("Zoom in");
    // Three fifths of the way down, at 125%.
    desk.scrollTop = 3000;
    await press("Fit");
    expect(desk.scrollTop).toBe(2400);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
