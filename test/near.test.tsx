// @vitest-environment jsdom
import { act, useRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { useNear } from "../ui/hooks.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../ui/pdfjs.js", () => ({}));
afterEach(() => vi.unstubAllGlobals());

test("a page that came near and went again between two reports isn't near", async () => {
  let report: (...near: boolean[]) => void = () => undefined;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(hear: (entries: unknown[]) => void) {
        report = (...near) => hear(near.map((isIntersecting) => ({ isIntersecting })));
      }
      observe() {}
      disconnect() {}
    },
  );
  const host = document.createElement("div");
  const root = createRoot(host);
  function Page() {
    const page = useRef<HTMLDivElement>(null);
    return <div ref={page}>{useNear(page, useRef(null)) ? "near" : "far"}</div>;
  }
  await act(async () => root.render(<Page />));
  await act(async () => report(true, false));
  expect(host.textContent).toBe("far");
  await act(async () => report(false, true));
  expect(host.textContent).toBe("near");
  await act(async () => root.unmount());
});
