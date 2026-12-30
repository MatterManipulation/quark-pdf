// @vitest-environment jsdom
// PDF in the hand: the pages are the screen, a tap has them alone, two fingers
// come closer, and what is marked is commented on in a sheet and handed over
// from the bar. pdf.js needs a canvas jsdom lacks: its pages are drawn by hand.
import { testClient, testFrame, testPeers, testWindowPort } from "@matter/testing";
import { act, type ReactNode, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Comment, Library } from "../src/model.js";
import { pdfService } from "../src/service.js";
import { DocumentPlace } from "../ui/DocumentView.js";
import { EndPageContext } from "../ui/hand/HandLayout.js";
import { NoteDock } from "../ui/hand/NoteDock.js";
import { pinchedTo, usePinch } from "../ui/hand/pinch.js";
import { usePageRead } from "../ui/hand/reading.js";
import { LibraryPlace } from "../ui/LibraryView.js";
import { loadPdf, pageSizes } from "../ui/pdfjs.js";
import { views } from "../ui/views.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("pdfjs-dist", () => ({
  TextLayer: class {
    constructor(private readonly given: { container: HTMLElement }) {}
    async render() {
      this.given.container.textContent = "Text of the page";
    }
    cancel() {}
  },
}));
vi.mock("../ui/pdfjs.js", () => ({
  drawPages: vi.fn(),
  loadPdf: vi.fn(),
  pageSizes: vi.fn(),
  thumbnail: vi.fn(() => new Promise(() => undefined)),
}));
/** What the document last asked of its page: whether it is bare, and what Back does then. */
const full = vi.hoisted(() => ({ bare: false, back: () => {} }));
// The kit's test frame is a compact page's; that a finger is on it is said here.
vi.mock("@matter/ui", async (original) => ({
  ...(await original<typeof import("@matter/ui")>()),
  useInHand: () => true,
  useFullPage: (bare: boolean, back: () => void) => void Object.assign(full, { bare, back }),
}));

let root: Root;
let host: HTMLElement;
let end: HTMLElement;
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly hear: (entries: unknown[]) => void) {}
      observe() {
        this.hear([{ contentRect: { width: 360 }, borderBoxSize: [{ inlineSize: 360 }] }]);
      }
      unobserve() {}
      disconnect() {}
    },
  );
  // No page is near view: what is drawn on one is another test's.
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.mocked(loadPdf).mockResolvedValue({ numPages: 3, destroy() {} } as never);
  vi.mocked(pageSizes).mockResolvedValue(Array(3).fill({ width: 600, height: 800 }));
  host = document.body.appendChild(document.createElement("div"));
  end = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  end.remove();
  vi.unstubAllGlobals();
});

const at = "2026-12-30T00:00:00.000Z";
const comment = (over: Partial<Comment> = {}): Comment => ({
  id: "c1",
  document: "d1",
  version: 1,
  anchor: { kind: "page", page: 2 },
  body: "Say how many",
  author: "agent",
  at,
  status: "open",
  replies: [],
  ...over,
});
const libraryOf = (comments: Library["comments"] = []): Library => ({
  root: "/data",
  followsChecked: true,
  documents: [
    {
      id: "d1",
      title: "Harbour report",
      following: false,
      at,
      versions: [
        {
          n: 1,
          file: "documents/d1/v1.pdf",
          at,
          author: "agent",
          pages: 3,
          bytes: 1,
          sha256: "1",
        },
      ],
      seen: 1,
    },
  ],
  comments,
});

const settle = async () => {
  for (let i = 0; i < 6; i++)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
};

/** `place` in the hand, over a library with `comments`. */
async function inHand(
  place: (client: ReturnType<typeof testClient>) => ReactNode,
  comments: Library["comments"] = [],
) {
  const port = testWindowPort();
  port.set(pdfService.state, libraryOf(comments));
  port.on(pdfService.comment, () => comment());
  port.on(pdfService.reply, () => comment());
  port.on(pdfService.setStatus, () => {});
  port.on(pdfService.handOff, () => {});
  const client = testClient({ fileUrl: (path) => `http://pdf${path}` });
  const frame = testFrame({ compact: true });
  const peers = testPeers([{ name: "Here", port }], { views });
  await act(async () => root.render(peers.window(frame.wrap(place(client))).element));
  await settle();
  return { port, frame };
}
const documentPlace = (client: ReturnType<typeof testClient>) => (
  <EndPageContext.Provider value={end}>
    <DocumentPlace client={client} params={{ id: "d1" }} />
  </EndPageContext.Provider>
);

const button = (name: string, within: ParentNode = document) =>
  [...within.querySelectorAll("button")].find(
    (each) => (each.getAttribute("aria-label") ?? each.textContent ?? "").trim() === name,
  );
const press = (element: HTMLElement | null | undefined) =>
  act(async () => {
    if (!element) throw new Error("nothing to press");
    element.click();
  });
const write = async (field: HTMLInputElement | HTMLTextAreaElement | null, words: string) => {
  if (!field) throw new Error("no field");
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  await settle();
};
const desk = () => host.querySelector<HTMLElement>(".pdf-desk");

test("a document is its pages, with no toolbar or list beside them", async () => {
  await inHand(documentPlace);
  expect(host.querySelectorAll(".pdf-page")).toHaveLength(3);
  expect(host.querySelector(".pdf-toolbar")).toBeNull();
  expect(button("Select text")?.getAttribute("aria-pressed")).toBe("true");
});

test("a tap has the pages alone, and another or Back gives the head and the bar back", async () => {
  await inHand(documentPlace);
  await press(desk());
  expect(full.bare).toBe(true);
  await press(desk());
  expect(full.bare).toBe(false);
  await press(desk());
  await act(async () => full.back());
  expect(full.bare).toBe(false);
});

test("Hand over waits for a comment, and then goes from the bar", async () => {
  const { frame } = await inHand(documentPlace);
  expect(frame.actions().dock).toMatchObject({ disabled: "Comment first" });
  await act(async () => root.unmount());
  root = createRoot(host);
  const { port, frame: asked } = await inHand(documentPlace, [comment()]);
  await act(async () => asked.actions().dock?.onSelect());
  expect(port.callsOf(pdfService.handOff)).toEqual([{ document: "d1", seen: null, to: "matter" }]);
});

test("a box drawn is commented on in a sheet, and the finger then scrolls again", async () => {
  // jsdom lays nothing out: the page's marks are 400 by 400.
  const layout = vi
    .spyOn(Element.prototype, "getBoundingClientRect")
    .mockReturnValue(new DOMRect(0, 0, 400, 400));
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  const { port } = await inHand(documentPlace);
  await press(button("Draw a box"));
  const marks = host.querySelector(".pdf-marks[data-drawing]");
  for (const [type, spot] of [
    ["pointerdown", 100],
    ["pointermove", 200],
    ["pointerup", 200],
  ] as const)
    await act(async () => {
      marks?.dispatchEvent(
        new MouseEvent(type, { bubbles: true, clientX: spot, clientY: spot, button: 0 }),
      );
    });
  layout.mockRestore();
  await write(document.querySelector("[role=dialog] textarea"), "A chart goes here");
  expect(port.callsOf(pdfService.comment)).toMatchObject([
    {
      document: "d1",
      version: 1,
      anchor: { kind: "area", page: 1, box: { x: 0.25, y: 0.25, w: 0.25, h: 0.25 } },
      body: "A chart goes here",
    },
  ]);
  expect(document.querySelector("[role=dialog] textarea")).toBeNull();
  expect(button("Select text")?.getAttribute("aria-pressed")).toBe("true");
});

test("a comment on its page is answered and resolved by words under it", async () => {
  const { port } = await inHand(documentPlace, [comment()]);
  expect(end.querySelector("textarea")).toBeNull();
  await press(button("Reply", end));
  await write(end.querySelector("textarea"), "Nine");
  expect(port.callsOf(pdfService.reply)).toEqual([{ comment: "c1", body: "Nine" }]);
  expect(end.querySelector("textarea")).toBeNull();
  await press(button("Resolve", end));
  expect(port.callsOf(pdfService.setStatus)).toEqual([{ comment: "c1", status: "resolved" }]);
});

test("the comments' bar takes one on the whole version", async () => {
  const { port } = await inHand(() => (
    <NoteDock doc={libraryOf().documents[0] as Library["documents"][number]} version={undefined} />
  ));
  await write(document.querySelector("input"), "Shorter overall");
  expect(port.callsOf(pdfService.comment)).toEqual([
    { document: "d1", version: 1, anchor: { kind: "version" }, body: "Shorter overall" },
  ]);
  expect(document.querySelector("input")?.value).toBe("");
});

test("the library is rows with Open a PDF in the bar and no button on a row", async () => {
  const { frame } = await inHand((client) => <LibraryPlace client={client} params={{}} />);
  expect(frame.actions().dock?.label).toBe("Open a PDF…");
  expect(host.querySelectorAll(".pdf-card")).toHaveLength(1);
  expect(button("Remove Harbour report")).toBeUndefined();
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
      scroller?.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { touches }));
    });
  await fingers("touchstart", 50);
  await fingers("touchmove", 100);
  expect(pages?.style.transform).toBe("translate(-100px, -100px) scale(2)");
  expect(zoomed).toEqual([]);
  await fingers("touchend", 0, 1);
  expect(zoomed).toEqual([2]);
});

test("the page read is the first at the top and the last at the end, with every page in sight", async () => {
  let top = 0;
  function Desk() {
    const ref = useRef<HTMLDivElement>(null);
    const read = usePageRead(ref, true);
    return (
      <div ref={ref} data-read={read}>
        {[1, 2, 3, 4].map((page) => (
          <div key={page} className="pdf-page" data-side="current" data-page={page} />
        ))}
      </div>
    );
  }
  const layout = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
    this: Element,
  ) {
    const page = Number((this as HTMLElement).dataset.page ?? 0);
    return page ? new DOMRect(0, (page - 1) * 200 - top, 360, 200) : new DOMRect(0, 0, 360, 700);
  });
  await act(async () => root.render(<Desk />));
  const scroller = host.querySelector<HTMLElement>("[data-read], div > div");
  if (!scroller) throw new Error("No desk");
  Object.defineProperties(scroller, {
    scrollHeight: { value: 800 },
    clientHeight: { value: 700 },
    scrollTop: { get: () => top },
  });
  const read = async (to: number) => {
    top = to;
    await act(async () => {
      scroller.dispatchEvent(new Event("scroll"));
      await new Promise(requestAnimationFrame);
    });
    return scroller.dataset.read;
  };
  expect(await read(0)).toBe("1");
  expect(await read(100)).toBe("4");
  layout.mockRestore();
});
