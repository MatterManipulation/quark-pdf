// @vitest-environment jsdom
// PDF in the hand: the pages are the screen, a tap has them alone, two fingers
// come closer, and what is marked is commented on in a sheet and handed over
// from the bar. pdf.js needs a canvas jsdom lacks: its pages are drawn by hand.
import { testClient, testFrame, testPeers, testWindowPort } from "@matter/testing";
import { act, type ReactNode, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Comment, Library } from "../src/model.js";
import { pdfService } from "../src/service.js";
import { DocumentPlace } from "../ui/DocumentView.js";
import { EndPageContext, HandLayout } from "../ui/hand/HandLayout.js";
import { NoteDock } from "../ui/hand/NoteDock.js";
import { pinchedTo, usePinch } from "../ui/hand/pinch.js";
import { usePageRead } from "../ui/hand/reading.js";
import { LibraryPlace } from "../ui/LibraryView.js";
import { Pages } from "../ui/Pages.js";
import { PageView } from "../ui/PageView.js";
import { loadPdf, pageSizes, thumbnail } from "../ui/pdfjs.js";
import { views } from "../ui/views.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("../ui/carried-pdfjs.js", () => ({
  pdfjs: async () => ({
    TextLayer: class {
      constructor(private readonly given: { container: HTMLElement }) {}
      async render() {
        this.given.container.textContent = "Text of the page";
      }
      cancel() {}
    },
  }),
}));
vi.mock("../ui/pdfjs.js", () => ({
  drawPages: vi.fn(),
  loadPdf: vi.fn(),
  pageSizes: vi.fn(),
  thumbnail: vi.fn(() => new Promise(() => undefined)),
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
  vi.restoreAllMocks();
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
const libraryOf = (comments: Library["comments"] = [], versions = 1): Library => ({
  root: "/data",
  followsChecked: true,
  documents: [
    {
      id: "d1",
      title: "Harbour report",
      following: false,
      at,
      versions: Array.from({ length: versions }, (_, index) => ({
        n: index + 1,
        file: `documents/d1/v${index + 1}.pdf`,
        at,
        author: "agent" as const,
        pages: 3,
        bytes: 1,
        sha256: String(index + 1),
      })),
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
  library = libraryOf(comments),
  frame = testFrame({ hand: true }),
) {
  const port = testWindowPort();
  port.set(pdfService.state, library);
  port.on(pdfService.comment, () => comment());
  port.on(pdfService.reply, () => comment());
  port.on(pdfService.setStatus, () => {});
  port.on(pdfService.handOff, () => {});
  const pickFile = vi.fn(async () => null);
  const client = testClient({ fileUrl: (path) => `http://pdf${path}`, pickFile });
  const peers = testPeers([{ name: "Here", port }], { views });
  await act(async () => root.render(peers.window(frame.wrap(place(client))).element));
  await settle();
  return { port, frame, pickFile };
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
type Field = HTMLInputElement | HTMLTextAreaElement | null;
const type = (field: Field, words: string) =>
  act(async () => {
    if (!field) throw new Error("no field");
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const enter = async (field: Field) => {
  await act(async () => {
    field?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  await settle();
};
const write = async (field: Field, words: string) => {
  await type(field, words);
  await enter(field);
};
/** The comments' bar: its field, and the arrow that sends it. */
const noteBar = () => document.querySelector('section[aria-label^="A comment on all of"]');
const noteField = () => noteBar()?.querySelector("textarea") ?? null;
const sendNote = async () => {
  await press(noteBar()?.querySelector("button"));
  await settle();
};
const sheet = () => document.querySelector<HTMLTextAreaElement>("[role=dialog] textarea");
/** Fingers on the first page, whose marks are 400 by 400: jsdom lays nothing out. */
async function draw(...touches: readonly (readonly [type: string, spot: number, id?: number])[]) {
  const layout = vi
    .spyOn(Element.prototype, "getBoundingClientRect")
    .mockReturnValue(new DOMRect(0, 0, 400, 400));
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  const marks = host.querySelector(".pdf-marks[data-drawing]");
  for (const [type, spot, pointerId = 1] of touches)
    await act(async () => {
      marks?.dispatchEvent(
        Object.assign(
          new MouseEvent(type, { bubbles: true, clientX: spot, clientY: spot, button: 0 }),
          { pointerId, isPrimary: pointerId === 1 },
        ),
      );
    });
  layout.mockRestore();
}
const desk = () => host.querySelector<HTMLElement>(".pdf-desk");

test("a document is its pages, with no toolbar or list beside them", async () => {
  await inHand(documentPlace);
  expect(host.querySelectorAll(".pdf-page")).toHaveLength(3);
  expect(host.querySelector(".pdf-toolbar")).toBeNull();
  expect(button("Select text")?.getAttribute("aria-pressed")).toBe("true");
});

test("a tap has the pages alone, and another or Back gives the head and the bar back", async () => {
  const { frame } = await inHand(documentPlace);
  const bare = () => document.querySelector("[data-bare]") !== null;
  await press(desk());
  expect(bare()).toBe(true);
  await press(desk());
  expect(bare()).toBe(false);
  await press(desk());
  await act(async () => frame.back());
  expect(bare()).toBe(false);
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
  const { port } = await inHand(documentPlace);
  await press(button("Draw a box"));
  await draw(["pointerdown", 100], ["pointermove", 200], ["pointerup", 200]);
  await write(sheet(), "A chart goes here");
  expect(port.callsOf(pdfService.comment)).toMatchObject([
    {
      document: "d1",
      version: 1,
      anchor: { kind: "area", page: 1, box: { x: 0.25, y: 0.25, w: 0.25, h: 0.25 } },
      body: "A chart goes here",
    },
  ]);
  expect(sheet()).toBeNull();
  expect(button("Select text")?.getAttribute("aria-pressed")).toBe("true");
});

test("Back keeps the box drawn and the words about it, for the bar to go on with", async () => {
  const { port, frame } = await inHand(documentPlace);
  await press(button("Draw a box"));
  await draw(["pointerdown", 100], ["pointermove", 200], ["pointerup", 200]);
  await type(sheet(), "A chart goes here");
  await act(async () => frame.back());
  expect(sheet()).toBeNull();
  await act(async () => frame.actions().dock?.onSelect());
  expect(sheet()?.value).toBe("A chart goes here");
  await enter(sheet());
  expect(port.callsOf(pdfService.comment)).toMatchObject([
    {
      anchor: { kind: "area", page: 1, box: { x: 0.25, y: 0.25, w: 0.25, h: 0.25 } },
      body: "A chart goes here",
    },
  ]);
});

/** Selects `quote` on the first page, as holding a word does. */
const selectWords = (quote: string) =>
  act(async () => {
    const page = host.querySelector(".pdf-page");
    const layout = vi
      .spyOn(Element.prototype, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(0, 0, 400, 400));
    vi.spyOn(window, "getSelection").mockReturnValue({
      isCollapsed: false,
      rangeCount: 1,
      anchorNode: page,
      getRangeAt: () => ({
        startContainer: page,
        endContainer: page,
        getClientRects: () => [new DOMRect(10, 10, 50, 10)],
        cloneContents: () => document.createRange().createContextualFragment(quote),
      }),
      removeAllRanges() {},
    } as unknown as Selection);
    document.dispatchEvent(new Event("selectionchange"));
    layout.mockRestore();
  });

test("a comment begun is what the bar goes on with, also once words are selected", async () => {
  const { port, frame } = await inHand(documentPlace);
  await press(button("Draw a box"));
  await draw(["pointerdown", 100], ["pointermove", 200], ["pointerup", 200]);
  await type(sheet(), "A chart goes here");
  await act(async () => frame.back());
  await selectWords("One in nine");
  expect(frame.actions().dock?.label).toBe("Go on with your comment");
  expect(document.querySelector(".pdf-hand-bar")?.textContent).not.toContain("One in nine");
  await act(async () => frame.actions().dock?.onSelect());
  expect(sheet()?.value).toBe("A chart goes here");
  await enter(sheet());
  expect(port.callsOf(pdfService.comment)).toMatchObject([
    { anchor: { kind: "area", page: 1 }, body: "A chart goes here" },
  ]);
  // Sent, it leaves the next one its own place.
  await selectWords("One in nine");
  expect(frame.actions().dock?.label).toBe("Comment");
  await act(async () => frame.actions().dock?.onSelect());
  await write(sheet(), "Lead with this");
  expect(port.callsOf(pdfService.comment)[1]).toMatchObject({
    anchor: { kind: "text", quote: "One in nine" },
    body: "Lead with this",
  });
});

test("a second finger lets the box go: two fingers move the page", async () => {
  await inHand(documentPlace);
  await press(button("Draw a box"));
  await draw(
    ["pointerdown", 100],
    ["pointermove", 150],
    ["pointerdown", 300, 2],
    ["pointermove", 200],
    ["pointerup", 200],
  );
  expect(sheet()).toBeNull();
});

/** jsdom lays nothing out: each page is as tall as it says, under the one before,
 * the first under a head `head` tall that lies over them. */
function laidOut(head = 0) {
  const tall = (page: HTMLElement) => Number.parseFloat(page.style.height) || 0;
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return tall(this);
  });
  vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    const pages = [...host.querySelectorAll<HTMLElement>(".pdf-page")];
    return pages
      .slice(0, Math.max(0, pages.indexOf(this)))
      .reduce((sum, each) => sum + tall(each), head);
  });
}

test("a new version is read on from the same place on the same page", async () => {
  let top = 0;
  laidOut();
  vi.mocked(pageSizes).mockResolvedValue(Array(3).fill({ width: 600, height: 600 }));
  const { port } = await inHand(documentPlace);
  Object.defineProperty(desk(), "scrollTop", {
    get: () => top,
    set: (to: number) => {
      top = to;
    },
  });
  // Halfway down the second page, each 360 tall.
  top = 540;
  await act(async () => {
    desk()?.dispatchEvent(new Event("scroll"));
    await new Promise(requestAnimationFrame);
  });
  vi.mocked(pageSizes).mockResolvedValue(Array(3).fill({ width: 600, height: 900 }));
  await act(async () => port.set(pdfService.state, libraryOf([], 2)));
  await settle();
  // Each is 540 tall now.
  expect(top).toBe(810);
});

/** Three pages 600 tall at their full size, those of the version before over them while `compared`. */
function Stacked({
  scale = 0.5,
  compared = true,
  head = 0,
}: {
  scale?: number;
  compared?: boolean;
  head?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const pdf = { pdf: {} as never, sizes: Array(3).fill({ width: 600, height: 600 }) };
  return (
    <div
      ref={ref}
      className="pdf-desk"
      style={{ scrollPaddingTop: head }}
      data-read={usePageRead(ref, true)}
    >
      <Pages
        before={compared ? { n: 1, pdf } : undefined}
        current={{ n: 2, pdf }}
        scale={scale}
        gutter={0}
        root={ref}
        selectable
        changed={new Set()}
        active={() => false}
        onCanvas={() => undefined}
        marks={() => null}
      />
    </div>
  );
}
const stacked = (given: Parameters<typeof Stacked>[0] = {}) =>
  act(async () => root.render(testFrame({ hand: true }).wrap(<Stacked {...given} />)));
const scrollTo = (top: number) =>
  act(async () => {
    const at = desk();
    if (!at) throw new Error("No desk");
    at.scrollTop = top;
    at.dispatchEvent(new Event("scroll"));
    await new Promise(requestAnimationFrame);
  });

test("compared, the place read in the version before stays as the phone is turned", async () => {
  laidOut();
  await stacked();
  // Each page is 300 tall: halfway down the second of the version before.
  await scrollTo(750);
  await stacked({ scale: 1 });
  expect(desk()?.scrollTop).toBe(1500);
});

test.each([
  ["the version before's first page", 150, 150],
  ["the version before's second", 750, 450],
  ["this version's second", 1050, 450],
])("Compare turned off on %s leaves the same place of that page", async (_, from, to) => {
  laidOut();
  await stacked();
  await scrollTo(from);
  await stacked({ compared: false });
  expect(desk()?.scrollTop).toBe(to);
});

test.each([
  ["this version's first page", 300, 0],
  ["the version before's second", 600, 300],
  ["this version's second", 900, 300],
])(
  "with %s right under the head, Compare turned off leaves that page there",
  async (_, from, to) => {
    laidOut(80);
    await stacked({ head: 80 });
    await scrollTo(from);
    await stacked({ compared: false, head: 80 });
    expect(desk()?.scrollTop).toBe(to);
  },
);

test("with a page right under the head, Compare turned on leaves it there", async () => {
  laidOut(80);
  await stacked({ compared: false, head: 80 });
  await scrollTo(300);
  await stacked({ head: 80 });
  expect(desk()?.scrollTop).toBe(900);
});

test("compared with a longer version, the bar counts no page past the last of the one shown", async () => {
  laidOut();
  vi.mocked(loadPdf).mockImplementation(
    async (url) => ({ numPages: url.at(-5) === "1" ? 4 : 3 }) as never,
  );
  vi.mocked(pageSizes).mockImplementation(async (pdf) =>
    Array(pdf.numPages).fill({ width: 600, height: 600 }),
  );
  await inHand(
    (client) => (
      <EndPageContext.Provider value={end}>
        <DocumentPlace client={client} params={{ id: "d1", compare: true }} />
      </EndPageContext.Provider>
    ),
    [],
    libraryOf([], 2),
  );
  expect(host.querySelectorAll(".pdf-page")).toHaveLength(7);
  await scrollTo(6 * 360 + 10);
  expect(document.querySelector(".pdf-hand-count")?.textContent).toBe("3 of 3");
});

test("compared, a page of the version before counts as the page it is over", async () => {
  laidOut();
  await stacked();
  for (const [top, page] of [
    [10, "1"],
    [310, "1"],
    [610, "2"],
    [910, "2"],
  ] as const) {
    await scrollTo(top);
    expect(desk()?.dataset.read).toBe(page);
  }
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

test("a reply that wasn't kept says so by its words, which stay", async () => {
  const { port } = await inHand(documentPlace, [comment()]);
  port.fail(pdfService.reply, {
    code: "COMMENT_NOT_FOUND",
    message: "That comment is gone.",
  });
  await press(button("Reply", end));
  await write(end.querySelector("textarea"), "Nine");
  expect(end.querySelector(".pdf-thread")?.textContent).toContain("That comment is gone.");
  expect(end.querySelector("textarea")?.value).toBe("Nine");
  await press(button("Cancel", end));
});

test("a page far from view lets go of what PDF.js keeps to draw it, and a pinch draws no more", async () => {
  const seen: ((near: boolean) => void)[] = [];
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(hear: (entries: { isIntersecting: boolean }[]) => void) {
        seen.push((isIntersecting) => hear([{ isIntersecting }]));
      }
      observe() {}
      disconnect() {}
    },
  );
  const page = { getViewport: vi.fn(() => ({ width: 1, height: 1 })), cleanup: vi.fn() };
  const getPage = vi.fn(async () => page);
  const draw = (paused: boolean) =>
    act(async () =>
      root.render(
        <PageView
          pdf={{ getPage } as never}
          number={1}
          size={{ width: 1, height: 1 }}
          scale={1}
          root={{ current: null }}
          selectable
          paused={paused}
        />,
      ),
    );
  vi.spyOn(console, "warn").mockImplementation(() => {});
  await draw(true);
  await act(async () => seen[0]?.(true));
  expect(getPage).not.toHaveBeenCalled();
  await draw(false);
  expect(getPage).toHaveBeenCalledTimes(1);
  expect(page.cleanup).not.toHaveBeenCalled();
  await act(async () => seen[0]?.(false));
  expect(page.cleanup).toHaveBeenCalledTimes(1);
});

test("the comments' bar takes one on the whole version", async () => {
  const { port } = await inHand(() => (
    <NoteDock doc={libraryOf().documents[0] as Library["documents"][number]} version={undefined} />
  ));
  await type(noteField(), "Shorter overall");
  await sendNote();
  expect(port.callsOf(pdfService.comment)).toEqual([
    { document: "d1", version: 1, anchor: { kind: "version" }, body: "Shorter overall" },
  ]);
  expect(noteField()?.value).toBe("");
});

test("a note begun on a version is about that one, though another arrives", async () => {
  const { port } = await inHand((client) => (
    <HandLayout client={client} place={{ view: "review", params: { id: "d1" } }}>
      <DocumentPlace client={client} params={{ id: "d1" }} />
    </HandLayout>
  ));
  await type(noteField(), "Shorter overall");
  await act(async () => port.set(pdfService.state, libraryOf([], 2)));
  await settle();
  expect(noteField()?.value).toBe("Shorter overall");
  await sendNote();
  expect(port.callsOf(pdfService.comment)).toMatchObject([{ version: 1, body: "Shorter overall" }]);
});

test("the library is rows with Open a PDF in the bar and no button on a row", async () => {
  const { frame } = await inHand((client) => <LibraryPlace client={client} params={{}} />);
  expect(frame.actions().dock?.label).toBe("Open a PDF…");
  expect(host.querySelectorAll(".pdf-card")).toHaveLength(1);
  expect(button("Remove Harbour report")).toBeUndefined();
});

test("+ on another computer's shelf opens the chooser there, once, whichever page draws it", async () => {
  // Its window goes to that computer's library asking for one, at the list.
  const library = (client: ReturnType<typeof testClient>) => (
    <HandLayout client={client} place={{ view: "library", params: { choose: true } }}>
      <LibraryPlace client={client} params={{ choose: true }} />
    </HandLayout>
  );
  const { pickFile } = await inHand(library);
  expect(pickFile).toHaveBeenCalledTimes(1);
  await act(async () => root.unmount());
  root = createRoot(host);
  // Opened at its place, the window shows the library as its item.
  const opened = await inHand(library, [], libraryOf(), testFrame({ hand: true, endPanel: true }));
  expect(opened.pickFile).toHaveBeenCalledTimes(1);
});

test("covers are read for the rows near the screen, and none behind an open document", async () => {
  const seen: { row: Element; hear(isIntersecting: boolean): void }[] = [];
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(private readonly said: (entries: { isIntersecting: boolean }[]) => void) {}
      observe(row: Element) {
        seen.push({ row, hear: (isIntersecting) => this.said([{ isIntersecting }]) });
      }
      disconnect() {}
    },
  );
  const [first] = libraryOf().documents;
  if (!first) throw new Error("no document");
  const many = {
    ...libraryOf(),
    documents: ["d1", "d2", "d3"].map((id) => ({
      ...first,
      id,
      versions: first.versions.map((each) => ({ ...each, file: `documents/${id}/v1.pdf` })),
    })),
  };
  const near = async (rows: number) => {
    await act(async () => {
      for (const { hear } of seen.filter(({ row }) => row.matches(".pdf-card")).slice(0, rows))
        hear(true);
    });
    await settle();
  };
  const read = () => vi.mocked(thumbnail).mock.calls.map(([url]) => url);
  vi.mocked(thumbnail).mockClear();
  await inHand((client) => <LibraryPlace client={client} params={{}} />, [], many);
  expect(read()).toEqual([]);
  await near(2);
  expect(read()).toEqual([
    "http://pdf/data/documents/d1/v1.pdf",
    "http://pdf/data/documents/d2/v1.pdf",
  ]);

  await act(async () => root.unmount());
  root = createRoot(host);
  seen.length = 0;
  vi.mocked(thumbnail).mockClear();
  await inHand(
    (client) => (
      <HandLayout client={client} place={{ view: "review", params: { id: "d1" } }}>
        <DocumentPlace client={client} params={{ id: "d1" }} />
      </HandLayout>
    ),
    [],
    many,
    testFrame({ hand: true, endPanel: true }),
  );
  await near(3);
  expect(read()).toEqual([]);
});

test("a new version's cover is read once the document open over the library is left", async () => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(private readonly said: (entries: { isIntersecting: boolean }[]) => void) {}
      observe() {
        this.said([{ isIntersecting: true }]);
      }
      disconnect() {}
    },
  );
  vi.mocked(thumbnail).mockReset();
  vi.mocked(thumbnail).mockResolvedValue("data:image/png;base64,AAAA");
  const read = () => vi.mocked(thumbnail).mock.calls.map(([url]) => url.slice(-6));
  let open: (behind: boolean) => void = () => undefined;
  function Behind({ client }: { client: ReturnType<typeof testClient> }) {
    const [behind, setBehind] = useState(false);
    open = setBehind;
    return <LibraryPlace client={client} params={{}} behind={behind} />;
  }
  const { port } = await inHand((client) => <Behind client={client} />);
  const cover = host.querySelector("img");
  Object.defineProperties(cover, { naturalWidth: { value: 3 }, naturalHeight: { value: 4 } });
  await act(async () => cover?.dispatchEvent(new Event("load")));
  expect(read()).toEqual(["v1.pdf"]);
  await act(async () => open(true));
  await act(async () => port.set(pdfService.state, libraryOf([], 2)));
  await settle();
  expect(read()).toEqual(["v1.pdf"]);
  await act(async () => open(false));
  await settle();
  expect(read()).toEqual(["v1.pdf", "v2.pdf"]);
  vi.mocked(thumbnail).mockReset();
  vi.mocked(thumbnail).mockImplementation(() => new Promise(() => undefined));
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
  // Fitted, there is nothing smaller to see: the pages stay as wide as the screen.
  await fingers("touchstart", 100);
  await fingers("touchmove", 40);
  expect(pages?.style.transform).toMatch(/ scale\(1\)$/);
});

test("the page read is the first at the top and the last at the end, with every page in sight", async () => {
  let top = 0;
  let pages = [1, 2, 3, 4];
  let tall = 800;
  function Desk() {
    const ref = useRef<HTMLDivElement>(null);
    const read = usePageRead(ref, true);
    return (
      <div ref={ref} data-read={read}>
        {pages.map((page) => (
          <div key={page} className="pdf-page" data-side="current" data-page={page} />
        ))}
      </div>
    );
  }
  const asked = vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return (Number(this.dataset.page ?? 1) - 1) * 200;
  });
  await act(async () => root.render(<Desk />));
  const scroller = host.querySelector<HTMLElement>("[data-read], div > div");
  if (!scroller) throw new Error("No desk");
  Object.defineProperties(scroller, {
    scrollHeight: { get: () => tall },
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
  // In a long one it is found without asking where each page is.
  pages = Array.from({ length: 500 }, (_, index) => index + 1);
  tall = 100_000;
  await act(async () => root.render(<Desk />));
  asked.mockClear();
  expect(await read(40_000)).toBe("202");
  expect(asked.mock.calls.length).toBeLessThan(20);
});
