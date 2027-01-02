// @vitest-environment jsdom
// A page's text over its drawing where the browser draws text at a size of its
// own, as an Android app's web view does at the phone's font size.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { PageView } from "../ui/PageView.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("../ui/carried-pdfjs.js", () => ({
  pdfjs: async () => ({
    TextLayer: class {
      async render() {}
      cancel() {}
    },
  }),
}));

test("the text over a page is told the size the phone draws text at, measured once", async () => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(private readonly hear: (entries: { isIntersecting: boolean }[]) => void) {}
      observe() {
        this.hear([{ isIntersecting: true }]);
      }
      disconnect() {}
    },
  );
  const asked = window.getComputedStyle.bind(window);
  let measured = 0;
  vi.spyOn(window, "getComputedStyle").mockImplementation((element) => {
    const style = asked(element);
    return new Proxy(style, {
      get: (own, key) => {
        if (key !== "fontSize") return Reflect.get(own, key);
        measured += 1;
        return `${Number.parseFloat(own.fontSize) * 0.8}px`;
      },
    });
  });
  const page = {
    getViewport: () => ({ width: 1, height: 1 }),
    render: () => ({ promise: Promise.resolve(), cancel() {} }),
    streamTextContent: () => undefined,
    cleanup() {},
  };
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () =>
    root.render(
      [1, 2].map((number) => (
        <PageView
          key={number}
          pdf={{ getPage: async () => page } as never}
          number={number}
          size={{ width: 1, height: 1 }}
          scale={1}
          root={{ current: null }}
          selectable
        />
      )),
    ),
  );
  const layers = [...host.querySelectorAll<HTMLElement>(".textLayer")];
  expect(layers.map((layer) => layer.style.getPropertyValue("--pdf-text-zoom"))).toEqual([
    "0.8",
    "0.8",
  ]);
  expect(measured).toBe(1);
  // What it was measured with is gone.
  expect(document.body.children).toHaveLength(1);
  await act(async () => root.unmount());
});
