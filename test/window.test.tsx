// @vitest-environment jsdom
// PDF's windows drawn as Matter draws them, over a stand-in for the port
// Matter's shell gives a window (its live values and calls), read by role
// and visible text. pdf.js needs a canvas jsdom lacks: its pages are drawn
// by hand here.
import type { QuarkClient } from "@matter/sdk/window";
import { testClient, testPeers, testWindowPort } from "@matter/testing";
import type { WindowLocation } from "@matter/ui";
import { act, Suspense, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from "vitest";
import type { Library } from "../src/model.js";
import { type PageDrawing, pagesService, pdfService } from "../src/service.js";
import ui from "../ui/index.js";
import { LibraryPlace } from "../ui/LibraryView.js";
import { PageMarks } from "../ui/PageMarks.js";
import { drawPages, loadPdf, type PDFDocumentProxy, pageSizes, thumbnail } from "../ui/pdfjs.js";
import { type Selected, useSelection } from "../ui/selection.js";
import { views } from "../ui/views.js";

// pdf.js lays a page's text over it from the PDF's own stream: stood in for,
// as the pages here are drawn by hand.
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
/** What the sidebar says it picked, which a drawer over the page puts itself away for. */
const picks = vi.hoisted((): number[] => []);
vi.mock("@matter/ui", async (importActual) => ({
  ...(await importActual<typeof import("@matter/ui")>()),
  useSidebar: () => ({
    collapsed: false,
    endPanelCollapsed: false,
    picked: () => void picks.push(1),
    showList: () => {},
  }),
}));
vi.mock("../ui/pdfjs.js", () => ({
  drawPages: vi.fn(),
  loadPdf: vi.fn(() => new Promise(() => undefined)),
  pageSizes: vi.fn(() => new Promise(() => undefined)),
  thumbnail: vi.fn(() => new Promise(() => undefined)),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  picks.length = 0;
  laidOut();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

/** A run as Matter's shell carries it: each state member's value, which
 * `change` gives anew, and the calls the window makes, left unanswered. */
function runOf(values: {
  "workspace.state"?: Library;
  "pages.state"?: { readonly drawings: readonly PageDrawing[] };
}) {
  const run = testWindowPort();
  for (const service of [pdfService, pagesService])
    for (const member of Object.values(service))
      if (
        typeof member === "object" &&
        member !== null &&
        "kind" in member &&
        member.kind === "method"
      )
        run.hold(member);
  if (values["workspace.state"] !== undefined) run.set(pdfService.state, values["workspace.state"]);
  if (values["pages.state"] !== undefined) run.set(pagesService.state, values["pages.state"]);
  const change = (
    member: "workspace.state" | "pages.state",
    value: Library | { readonly drawings: readonly PageDrawing[] },
  ) =>
    act(async () => {
      if (member === "workspace.state") run.set(pdfService.state, value as Library);
      else run.set(pagesService.state, value as { readonly drawings: readonly PageDrawing[] });
    });
  return { ...run, port: run, change };
}

const client = (change: Partial<QuarkClient> = {}) =>
  testClient({ fileUrl: (path: string) => `file://${path}`, ...change });

async function draw(
  run: ReturnType<typeof runOf>,
  at: WindowLocation,
  view: "View" | "Controller",
  given = client(),
  here = true,
) {
  const Drawn = ui[view];
  if (!Drawn) throw new Error(`The UI has no ${view}`);
  const inner = (
    <Suspense fallback={null}>
      <Drawn client={given} />
    </Suspense>
  );
  const win = here
    ? run.window(inner, { at })
    : testPeers([{ name: "studio", port: run.port, here: false }]).window(inner, { at });
  await act(async () => root.render(win.element));
  return win;
}

const press = (name: string) =>
  act(async () =>
    [...document.querySelectorAll("button")]
      .find((each) => (each.getAttribute("aria-label") ?? each.textContent ?? "").trim() === name)
      ?.click(),
  );

// Documents still being read have no version, so nothing draws a cover.
const library: Library = {
  root: "/data",
  followsChecked: true,
  documents: [
    {
      id: "d1",
      title: "Thesis",
      following: true,
      at: "2026-11-08T09:00:00Z",
      versions: [],
      seen: 0,
    },
    {
      id: "d2",
      title: "Lease",
      following: true,
      at: "2026-11-08T10:00:00Z",
      versions: [],
      seen: 0,
    },
  ],
  comments: [],
};

test("the library lists its PDFs newest first, and removes one only once the person confirms", async () => {
  const run = runOf({ "workspace.state": library });
  await draw(run, { view: "library", params: {} }, "View");
  const removes = [...document.querySelectorAll("button[aria-label^='Remove ']")].map((each) =>
    each.getAttribute("aria-label"),
  );
  expect(removes).toEqual(["Remove Lease", "Remove Thesis"]);
  await press("Remove Thesis");
  expect(run.calls).toEqual([]);
  await press("Remove");
  expect(run.calls).toEqual([
    { service: "workspace", member: "remove", input: { document: "d1" } },
  ]);
});

test("a card marks a document not yet looked at as New, and a later version as New version", async () => {
  const unseen = (id: string, title: string, versions: number) => ({
    ...(reviewed(versions, []).documents[0] as Library["documents"][number]),
    id,
    title,
    seen: 0,
  });
  const run = runOf({
    "workspace.state": {
      ...library,
      documents: [unseen("d1", "Thesis", 1), { ...unseen("d2", "Lease", 2), seen: 1 }],
    },
  });
  await draw(run, { view: "library", params: {} }, "View");
  const card = (title: string) =>
    [...document.querySelectorAll("button")].find((each) => each.textContent?.startsWith(title));
  expect(card("Thesis")?.textContent).toMatch(/^Thesisv1.*New$/);
  expect(card("Lease")?.textContent).toMatch(/^Leasev2.*New version$/);
});

/** `files` dropped on the window, at `where`, as the shell gives a drop. */
const drop = (files: readonly File[], where = ".pdf-library") =>
  act(async () => {
    const event = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: { types: ["Files"], files } });
    document.querySelector(where)?.dispatchEvent(event);
  });

test("a dropped file that isn't a PDF says so, beside the PDFs dropped with it, which open", async () => {
  const run = runOf({ "workspace.state": library });
  await draw(
    run,
    { view: "library", params: {} },
    "View",
    client({ pathOf: (file: File) => `/work/${file.name}` }),
  );
  await drop([new File(["a"], "notes.txt")]);
  expect(host.textContent).toContain("notes.txt isn't a PDF.");
  expect(run.calls).toEqual([]);
  await drop([new File(["a"], "plan.pdf"), new File(["b"], "a.txt"), new File(["c"], "b.doc")]);
  expect(host.textContent).not.toContain("notes.txt");
  expect(host.textContent).toContain("2 of those files aren't PDFs.");
  expect(run.calls).toEqual([
    { service: "workspace", member: "addFile", input: { path: "/work/plan.pdf" } },
  ]);
});

test("a document's whole title shows on its card when the pointer rests there", async () => {
  const long = "A very long thesis title that the card cuts after two lines of the library";
  const [first] = library.documents;
  if (!first) throw new Error("No document");
  const run = runOf({
    "workspace.state": {
      ...library,
      documents: [{ ...first, title: long }],
    },
  });
  await draw(run, { view: "library", params: {} }, "View");
  const card = [...document.querySelectorAll("button")].find((each) =>
    each.textContent?.includes(long),
  );
  expect(card?.getAttribute("title")).toBe(long);
});

test("with PDFs on its shelf, the library opens another from a small icon at its head, under no second name", async () => {
  const run = runOf({ "workspace.state": library });
  const pickFile = vi.fn(async () => null);
  await draw(run, { view: "library", params: {} }, "View", client({ pickFile }));
  // The window's title is "PDF": no heading names the library again.
  expect(document.querySelector("h1, h2, h3")).toBeNull();
  const open = document.querySelector("button[aria-label='Open a PDF…']");
  expect(open?.textContent).toBe("");
  await press("Open a PDF…");
  expect(pickFile.mock.calls).toEqual([[{ title: "PDF", extensions: ["pdf"] }]]);
});

test("opened by Open a PDF, the library asks for a file once and drops the ask", async () => {
  const run = runOf({ "workspace.state": library });
  const pickFile = vi.fn(async () => null);
  const win = await draw(
    run,
    { view: "library", params: { choose: true } },
    "View",
    client({ pickFile }),
  );
  expect(pickFile.mock.calls).toEqual([[{ title: "PDF", extensions: ["pdf"] }]]);
  expect(win.navigationRequests).toEqual([{ how: "navigate", view: "library", params: {} }]);
});

// The Controller is drawn as Matter mounts it: in its own window of the quark's computer.
test("drawings that finish together are each answered", async () => {
  const drawing = (id: string) => ({ id, file: `/data/${id}.pdf`, pages: [1], width: 800 });
  const run = runOf({ "pages.state": { drawings: [drawing("a"), drawing("b")] } });
  const finish: ((images: string[]) => void)[] = [];
  vi.mocked(drawPages).mockImplementation(() => new Promise((resolve) => finish.push(resolve)));
  await draw(run, { view: "library", params: {} }, "Controller");
  expect(finish).toHaveLength(2);
  await act(async () => {
    for (const done of finish) done(["image"]);
  });
  expect(run.calls).toEqual([
    { service: "pages", member: "drawn", input: { drawing: "a", images: ["image"] } },
    { service: "pages", member: "drawn", input: { drawing: "b", images: ["image"] } },
  ]);
});

test("a drawing that goes before it is drawn stops, and answers nothing", async () => {
  const run = runOf({
    "pages.state": { drawings: [{ id: "a", file: "/data/a.pdf", pages: [1], width: 800 }] },
  });
  const started: { signal: AbortSignal; finish(images: string[]): void }[] = [];
  vi.mocked(drawPages).mockImplementation(
    (_url, _length, _pages, _width, signal) =>
      new Promise((resolve) => started.push({ signal, finish: resolve })),
  );
  await draw(run, { view: "library", params: {} }, "Controller");
  // Its caller stopped waiting, or its time ran out: the backend let it go.
  await run.change("pages.state", { drawings: [] });
  expect(started[0]?.signal.aborted).toBe(true);
  await act(async () => started[0]?.finish(["late"]));
  expect(run.calls).toEqual([]);
});

/** A window as wide as a laptop's: jsdom measures nothing, and draws no page near view. */
function laidOut({ near = false }: { near?: boolean } = {}) {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly hear: (entries: unknown[]) => void) {}
      observe() {
        this.hear([{ contentRect: { width: 1200 }, borderBoxSize: [{ inlineSize: 1200 }] }]);
      }
      disconnect() {}
    },
  );
  // Where the person reads: every page when `near`, none otherwise.
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(private readonly hear: (entries: unknown[]) => void) {}
      observe() {
        if (near) this.hear([{ isIntersecting: true }]);
      }
      disconnect() {}
    },
  );
}
afterEach(() => vi.unstubAllGlobals());

const versionOf = (n: number) => ({
  n,
  file: `documents/d1/v${n}.pdf`,
  at: "2026-11-08T09:00:00Z",
  author: "agent" as const,
  pages: 1,
  bytes: 1,
  sha256: String(n),
});
const thread = (id: string, version: number, body: string) => ({
  id,
  document: "d1",
  version,
  anchor: { kind: "page" as const, page: 1 },
  body,
  author: "person" as const,
  at: "2026-11-08T09:00:00Z",
  status: "open" as const,
  replies: [],
});
const reviewed = (versions: number, comments: Library["comments"]): Library => ({
  root: "/data",
  followsChecked: true,
  documents: [
    {
      id: "d1",
      title: "Thesis",
      following: false,
      at: "2026-11-08T09:00:00Z",
      versions: Array.from({ length: versions }, (_, index) => versionOf(index + 1)),
      seen: 1,
    },
  ],
  comments,
});
const labelled = (name: string) =>
  [...document.querySelectorAll("button")].filter(
    (each) => each.getAttribute("aria-label") === name,
  );

test("resolving one thread while another's resolve is under way resolves both", async () => {
  laidOut();
  const run = runOf({
    "workspace.state": reviewed(1, [thread("a", 1, "Shorter"), thread("b", 1, "Warmer")]),
  });
  await draw(run, { view: "review", params: { id: "d1" } }, "View");
  await act(async () => {
    for (const resolve of labelled("Resolve this comment")) resolve.click();
  });
  expect(run.calls.filter((call) => call.member === "setStatus")).toEqual([
    { service: "workspace", member: "setStatus", input: { comment: "a", status: "resolved" } },
    { service: "workspace", member: "setStatus", input: { comment: "b", status: "resolved" } },
  ]);
});

/** A PDF of one page, whose drawing is done once `drawn` is. In jsdom,
 * canvas fallback text stands in for the page's drawn contents. */
const pdfDrawn = (drawn: Promise<void>, contents = "", cleanup = () => true) =>
  ({
    getPage: async () => ({
      cleanup,
      getViewport: () => ({ width: 612, height: 792 }),
      render: ({ canvas }: { canvas: HTMLCanvasElement }) => ({
        promise: drawn.then(() => {
          canvas.textContent = contents;
        }),
        cancel() {},
      }),
      streamTextContent: () => ({}),
    }),
  }) as unknown as PDFDocumentProxy;

test("a version's pages take its threads, and count as seen, only once they are drawn as its own", async () => {
  laidOut({ near: true });
  const read = gate<PDFDocumentProxy>();
  const drawing = gate<void>();
  const first = pdfDrawn(Promise.resolve());
  vi.mocked(pageSizes).mockResolvedValue([{ width: 612, height: 792 }]);
  vi.mocked(loadPdf).mockImplementation((url) =>
    url.endsWith("v1.pdf") ? Promise.resolve(first) : read.opened,
  );
  const run = runOf({ "workspace.state": reviewed(2, [thread("a", 2, "On the second")]) });
  await draw(run, { view: "review", params: { id: "d1", version: 1 } }, "View");
  const page = () => document.querySelector('[data-page="1"]');
  expect(page()?.querySelector(".pdf-text")?.textContent).toBe("Text of the page");
  await draw(run, { view: "review", params: { id: "d1" } }, "View");
  const seen = () => run.calls.filter((call) => call.member === "seen");
  // v1's pages, still showing while v2 is read, aren't v2's to mark or to have been seen.
  expect(labelled("Thread 1: On the second")).toEqual([]);
  expect(seen()).toEqual([]);
  // Read, its page not drawn yet: what shows is still v1's drawing, as a
  // picture alone, with none of v1's text to select and none of v2's marks on it.
  await act(async () => read.open(pdfDrawn(drawing.opened)));
  expect(page()?.querySelector("canvas")).not.toBeNull();
  expect(page()?.querySelector(".pdf-text")?.textContent).toBe("");
  expect(page()?.hasAttribute("data-selectable")).toBe(false);
  expect(labelled("Thread 1: On the second")).toEqual([]);
  expect(seen()).toEqual([]);
  await act(async () => drawing.open());
  expect(page()?.hasAttribute("data-selectable")).toBe(true);
  expect(labelled("Thread 1: On the second")).toHaveLength(1);
  expect(seen()).toEqual([
    { service: "workspace", member: "seen", input: { document: "d1", version: 2 } },
  ]);
});

test("what a page was drawn from is let go once it is far from view, and once its window is closed", async () => {
  laidOut();
  let scroll: (near: boolean) => void = () => undefined;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(hear: (entries: unknown[]) => void) {
        scroll = (near) => hear([{ isIntersecting: near }]);
      }
      observe() {}
      disconnect() {}
    },
  );
  const cleanup = vi.fn(() => true);
  const pdf = pdfDrawn(Promise.resolve(), "Thesis", cleanup);
  vi.mocked(pageSizes).mockResolvedValue([{ width: 612, height: 792 }]);
  vi.mocked(loadPdf).mockResolvedValue(pdf);
  const drawing = () => document.querySelector('[data-page="1"] canvas')?.textContent;
  const run = runOf({ "workspace.state": reviewed(1, []) });
  await draw(run, { view: "review", params: { id: "d1" } }, "View");
  await act(async () => scroll(true));
  expect(drawing()).toBe("Thesis");
  expect(cleanup).not.toHaveBeenCalled();
  await act(async () => scroll(false));
  expect(drawing()).toBeUndefined();
  expect(cleanup).toHaveBeenCalledTimes(1);
  await act(async () => scroll(true));
  expect(drawing()).toBe("Thesis");
  await act(async () => root.render(null));
  expect(cleanup).toHaveBeenCalledTimes(2);
});

test("a page that couldn't be drawn doesn't keep showing the version before", async () => {
  laidOut({ near: true });
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const read = gate<PDFDocumentProxy>();
  vi.mocked(pageSizes).mockResolvedValue([{ width: 612, height: 792 }]);
  vi.mocked(loadPdf).mockImplementation((url) =>
    url.endsWith("v1.pdf") ? Promise.resolve(pdfDrawn(Promise.resolve())) : read.opened,
  );
  const run = runOf({ "workspace.state": reviewed(2, []) });
  await draw(run, { view: "review", params: { id: "d1", version: 1 } }, "View");
  await draw(run, { view: "review", params: { id: "d1" } }, "View");
  const drawing = gate<void>();
  await act(async () => read.open(pdfDrawn(drawing.opened)));
  expect(document.querySelector('[data-page="1"] canvas')).not.toBeNull();
  await act(async () => drawing.fail(new Error("Broken page")));
  const page = document.querySelector('[data-page="1"]');
  expect(page?.querySelector("canvas")).toBeNull();
  expect(page?.querySelector(".pdf-text")?.textContent).toBe("");
});

test("a document's latest version isn't seen for another's having been drawn", async () => {
  laidOut({ near: true });
  const read = gate<PDFDocumentProxy>();
  vi.mocked(pageSizes).mockResolvedValue([{ width: 612, height: 792 }]);
  vi.mocked(loadPdf).mockImplementation((url) =>
    url.includes("/d1/") ? Promise.resolve(pdfDrawn(Promise.resolve())) : read.opened,
  );
  const [first] = reviewed(2, []).documents;
  if (!first) throw new Error("No document");
  // Seen already to its latest, which is drawn: nothing of it is left to see.
  const thesis = { ...first, seen: 2 };
  const lease = {
    ...first,
    id: "d2",
    title: "Lease",
    versions: first.versions.map((each) => ({ ...each, file: `documents/d2/v${each.n}.pdf` })),
  };
  const run = runOf({
    "workspace.state": {
      root: "/data",
      followsChecked: true,
      documents: [thesis, lease],
      comments: [],
    },
  });
  const seen = () => run.calls.filter((call) => call.member === "seen").map((call) => call.input);
  await draw(run, { view: "review", params: { id: "d1" } }, "View");
  expect(document.querySelector('[data-page="1"] canvas')).not.toBeNull();
  // The other document, still being read: the first one's pages show meanwhile.
  await draw(run, { view: "review", params: { id: "d2" } }, "View");
  expect(seen()).toEqual([]);
  await act(async () => read.open(pdfDrawn(Promise.resolve())));
  expect(seen()).toEqual([{ document: "d2", version: 2 }]);
});

test("what was selected on one version isn't another's to quote", async () => {
  let selection: Selected | undefined;
  let select: (selected: Selected | undefined) => void = () => undefined;
  function Probe({ of }: { of: string }) {
    [selection, select] = useSelection(useRef<HTMLDivElement>(null), of);
    return null;
  }
  await act(async () => root.render(<Probe of="d1/1" />));
  await act(async () => select({ page: 1, quote: "As the first version has it", boxes: [] }));
  expect(selection?.quote).toBe("As the first version has it");
  await act(async () => root.render(<Probe of="d1/2" />));
  expect(selection).toBeUndefined();
  // Selected anew, it is the second's.
  await act(async () => select({ page: 1, quote: "As the second has it", boxes: [] }));
  expect(selection?.quote).toBe("As the second has it");
});

/** A promise the test settles. */
function gate<A>() {
  let open: (value: A) => void = () => undefined;
  let fail: (problem: Error) => void = () => undefined;
  const opened = new Promise<A>((resolve, reject) => {
    open = resolve;
    fail = reject;
  });
  return { open, fail, opened };
}

test("a PDF dropped on an open document opens as a document of its own, as on the library", async () => {
  laidOut({ near: true });
  vi.mocked(pageSizes).mockResolvedValue([{ width: 612, height: 792 }]);
  const run = runOf({ "workspace.state": reviewed(1, []) });
  await draw(
    run,
    { view: "review", params: { id: "d1" } },
    "View",
    client({ pathOf: (file: File) => `/work/${file.name}` }),
  );
  await drop([new File(["a"], "notes.txt")], ".pdf-frame");
  expect(host.textContent).toContain("notes.txt isn't a PDF.");
  await drop([new File(["a"], "plan.pdf")], ".pdf-frame");
  // Opened as its own document: nothing is asked of the one it was dropped on.
  expect(run.calls.filter((call) => call.member !== "seen")).toEqual([
    { service: "workspace", member: "addFile", input: { path: "/work/plan.pdf" } },
  ]);
});

test("a document an agent picked up says it was picked up, not that the agent is working", async () => {
  const [first] = library.documents;
  if (!first) throw new Error("No document");
  const run = runOf({
    "workspace.state": {
      ...library,
      documents: [
        {
          ...first,
          handoff: {
            at: "2026-11-08T11:00:00Z",
            pickedUp: "2026-11-08T11:01:00Z",
            pickedUpBy: "Claude",
          },
        },
      ],
    },
  });
  await draw(run, { view: "library", params: {} }, "View");
  expect(host.textContent).toContain("Claude is revising it");
  expect(host.textContent).not.toContain("working");
});

const handButton = () =>
  [...document.querySelectorAll("button")].find((each) => each.textContent?.includes("Hand to"));

test("Hand to agent waits for a comment that is open", async () => {
  laidOut();
  const resolved = { ...thread("a", 1, "Shorter"), status: "resolved" as const };
  const run = runOf({ "workspace.state": reviewed(1, [resolved]) });
  await draw(run, { view: "review", params: { id: "d1" } }, "View");
  expect(handButton()?.disabled).toBe(true);
  expect(handButton()?.title).toBe("Comment first");
  await run.change("workspace.state", reviewed(1, [resolved, thread("b", 1, "Warmer")]));
  expect(handButton()?.disabled).toBe(false);
  await act(async () => handButton()?.click());
  expect(run.calls.filter((call) => call.member === "handOff")).toEqual([
    {
      service: "workspace",
      member: "handOff",
      input: { document: "d1", seen: null, to: "matter" },
    },
  ]);
});

/** A Code thread's agent, as PDF keeps the one that made a document. */
const threadAgent = {
  id: "quark-agent:code/thread-1/r1",
  kind: "quark" as const,
  name: "Fix the infrastructure bugs",
  quark: { id: "code", title: "Code" },
};
const madeBy = (agent: Library["documents"][number]["agent"]): Library => {
  const initial = reviewed(1, [thread("a", 1, "Shorter")]);
  return { ...initial, documents: initial.documents.map((doc) => ({ ...doc, agent })) };
};

test("Hand to agent names the agent that made the document, and hands it to that one", async () => {
  laidOut();
  const run = runOf({ "workspace.state": madeBy(threadAgent) });
  await draw(run, { view: "review", params: { id: "d1" } }, "View");
  expect(handButton()?.textContent?.trim()).toBe("Hand to Fix the infrastructure bugs in Code");
  expect(handButton()?.title).toBe(
    "Send your comments to Fix the infrastructure bugs in Code for the next version",
  );
  await act(async () => handButton()?.click());
  expect(run.calls.filter((call) => call.member === "handOff")).toEqual([
    {
      service: "workspace",
      member: "handOff",
      input: { document: "d1", seen: threadAgent.id, to: "agent" },
    },
  ]);
});

test("a document the person added is handed to Matter's own agent", async () => {
  laidOut();
  const run = runOf({ "workspace.state": madeBy(undefined) });
  await draw(run, { view: "review", params: { id: "d1" } }, "View");
  expect(handButton()?.textContent?.trim()).toBe("Hand to Matter");
});

test("an agent gone is said, and Matter's own is offered in its place for the person to press", async () => {
  laidOut();
  const run = runOf({ "workspace.state": madeBy({ ...threadAgent, gone: true }) });
  await draw(run, { view: "review", params: { id: "d1" } }, "View");
  const gone = host.querySelector('[role="status"]');
  expect(gone?.getAttribute("aria-label")).toBe("Fix the infrastructure bugs in Code is gone");
  // Its words, and the one word a narrow row says instead.
  expect(gone?.querySelector(".pdf-gone-label")?.textContent).toBe(
    "Fix the infrastructure bugs in Code is gone",
  );
  expect(gone?.querySelector(".pdf-gone-short")?.textContent).toBe("Gone");
  expect(handButton()?.textContent?.trim()).toBe("Hand to Matter");
  expect(run.calls.filter((call) => call.member === "handOff")).toEqual([]);
  await act(async () => handButton()?.click());
  expect(run.calls.filter((call) => call.member === "handOff")).toEqual([
    {
      service: "workspace",
      member: "handOff",
      input: { document: "d1", seen: threadAgent.id, to: "matter" },
    },
  ]);
});

/** The hand-off buttons, by what they say. */
const handButtons = () =>
  [...document.querySelectorAll("button")]
    .filter((each) => each.textContent?.includes("Hand to"))
    .map((each) => ({ words: each.textContent?.trim(), label: each.getAttribute("aria-label") }));

test("an agent outside Matter says so whatever it calls itself, beside Matter's own", async () => {
  laidOut();
  const outside = { id: "outside:s", kind: "outside" as const, name: "Matter" };
  const run = runOf({ "workspace.state": madeBy(outside) });
  await draw(run, { view: "review", params: { id: "d1" } }, "View");
  expect(handButtons()).toEqual([
    { words: "Hand to Matter outside Matter", label: "Hand to Matter outside Matter" },
    { words: "Hand to Matter", label: "Hand to Matter" },
  ]);
  // Matter's own is offered too: its session may have ended unheard.
  const own = [...document.querySelectorAll("button")].find(
    (each) => each.getAttribute("aria-label") === "Hand to Matter",
  );
  await act(async () => own?.click());
  expect(run.calls.filter((call) => call.member === "handOff")).toEqual([
    {
      service: "workspace",
      member: "handOff",
      input: { document: "d1", seen: "outside:s", to: "matter" },
    },
  ]);
});

test.each([
  [{ to: threadAgent }, "Handed to Fix the infrastructure bugs in Code"],
  [{ to: { ...threadAgent, gone: true as const } }, "Fix the infrastructure bugs in Code is gone"],
  [
    { to: { id: "outside:s", kind: "outside" as const, name: "claude-code" } },
    "Handed to claude-code outside Matter: it reads your comments if it asks again",
  ],
  // Who holds it is who picked it up: its agent handed to going is not its.
  [
    {
      to: { ...threadAgent, gone: true as const },
      pickedUp: "2026-11-08T11:01:00Z",
      picker: { id: "outside:p", kind: "outside" as const, name: "claude-code" },
    },
    "claude-code outside Matter is revising it",
  ],
  [
    {
      to: threadAgent,
      pickedUp: "2026-11-08T11:01:00Z",
      picker: {
        id: "outside:p",
        kind: "outside" as const,
        name: "claude-code",
        gone: true as const,
      },
    },
    "claude-code outside Matter is gone",
  ],
])("a hand-off names who holds it: %o", async (given, line) => {
  laidOut();
  const initial = madeBy(given.to);
  const state: Library = {
    ...initial,
    documents: initial.documents.map((doc) => ({
      ...doc,
      handoff: { at: "2026-11-08T11:00:00Z", ...given },
    })),
  };
  await draw(runOf({ "workspace.state": state }), { view: "review", params: { id: "d1" } }, "View");
  expect(host.textContent?.split(line)).toHaveLength(2);
  expect(host.querySelector(`[role="status"][aria-label="${line}"]`)).not.toBeNull();
});

test("the marking buttons stay named and show which tool is selected", async () => {
  laidOut();
  const run = runOf({ "workspace.state": reviewed(1, [thread("a", 1, "Shorter")]) });
  await draw(run, { view: "review", params: { id: "d1" } }, "View");
  const select = document.querySelector('button[aria-label="Select text"]');
  const box = document.querySelector('button[aria-label="Draw a box"]');
  expect(select?.getAttribute("aria-pressed")).toBe("true");
  expect(box?.getAttribute("aria-pressed")).toBe("false");
  await press("Draw a box");
  expect(box?.getAttribute("aria-pressed")).toBe("true");
  expect(select?.getAttribute("aria-pressed")).toBe("false");
  await press("Select text");
  expect(select?.getAttribute("aria-pressed")).toBe("true");
  expect(box?.getAttribute("aria-pressed")).toBe("false");
  expect(handButton()?.disabled).toBe(false);
});

test("a comment goes with Enter, as a message does; Shift+Enter starts a new line", async () => {
  laidOut();
  const run = runOf({ "workspace.state": reviewed(1, []) });
  await draw(run, { view: "review", params: { id: "d1" } }, "View");
  const box = document.querySelector(
    'textarea[aria-label="A comment on all of v1"]',
  ) as HTMLTextAreaElement;
  const type = (text: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(box, text);
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const key = (shiftKey: boolean) =>
    act(async () => {
      box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey, bubbles: true }));
    });
  const sent = () => run.calls.filter((call) => call.member === "comment");
  await type("Move opening day to April");
  await key(true);
  expect(sent()).toEqual([]);
  await key(false);
  expect(sent()).toHaveLength(1);
});

const answered = (version: number, resolvedIn?: number) => ({
  ...thread("a", version, "Fix this typo"),
  ...(resolvedIn ? { status: "resolved" as const, resolvedIn } : {}),
  replies: [
    { id: "r1", author: "agent" as const, body: "Fixed the typo", at: "2026-11-08T10:00:00Z" },
  ],
});

test("the answers in a version that resolved them are in view; a later version's are folded", async () => {
  laidOut();
  const run = runOf({ "workspace.state": reviewed(2, [answered(1, 2)]) });
  await draw(run, { view: "review", params: { id: "d1" } }, "View");
  expect(host.textContent).toContain("Fixed the typo");
  await run.change("workspace.state", reviewed(3, [answered(1, 2)]));
  await draw(run, { view: "review", params: { id: "d1", version: 3 } }, "View");
  expect(host.textContent).not.toContain("Fixed the typo");
});

test("a thread's Reply box shows once the person picks the thread, and leaves the keyboard be", async () => {
  laidOut();
  const run = runOf({ "workspace.state": reviewed(1, [answered(1)]) });
  await draw(run, { view: "review", params: { id: "d1" } }, "View");
  const replyBox = () => document.querySelector('textarea[aria-label="Reply"]');
  expect(replyBox()).toBeNull();
  // jsdom scrolls nothing: picking a thread scrolls to it.
  Element.prototype.scrollIntoView ??= () => undefined;
  Element.prototype.scrollTo ??= () => undefined;
  const body = document.querySelector(".pdf-thread-body") as HTMLElement;
  await act(async () => body.click());
  expect(replyBox()).not.toBeNull();
  expect(document.activeElement).not.toBe(replyBox());
});

test("a thread near the page read slides into view; one far away is gone to at once", async () => {
  laidOut();
  Element.prototype.scrollIntoView ??= () => undefined;
  Element.prototype.scrollTo ??= () => undefined;
  // A screen as tall as a page, and pages one under another.
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return (Number(this.dataset.page ?? 1) - 1) * 800;
  });
  const scrolled = vi.spyOn(Element.prototype, "scrollTo").mockReturnValue();
  onTestFinished(() => void vi.restoreAllMocks());
  vi.mocked(pageSizes).mockResolvedValue(
    Array.from({ length: 60 }, () => ({ width: 612, height: 792 })),
  );
  vi.mocked(loadPdf).mockResolvedValue(pdfDrawn(Promise.resolve()));
  const on = (page: number) => ({
    ...thread(`p${page}`, 1, `On ${page}`),
    anchor: { kind: "page" as const, page },
  });
  const run = runOf({ "workspace.state": reviewed(1, [on(2), on(50)]) });
  await draw(run, { view: "review", params: { id: "d1" } }, "View");
  const pick = (page: number) =>
    act(async () =>
      [...document.querySelectorAll<HTMLElement>(".pdf-thread-where")]
        .find((each) => each.textContent?.includes(`Page ${page}`))
        ?.click(),
    );
  await pick(2);
  expect(scrolled.mock.lastCall).toEqual([{ top: 800 - 800 / 3, behavior: "smooth" }]);
  await pick(50);
  expect(scrolled.mock.lastCall).toEqual([{ top: 49 * 800 - 800 / 3, behavior: "instant" }]);
});

test("a quote's pin is in the page's margin beside its line, and two on one line sit apart", async () => {
  const quoted = (id: string, x: number) => ({
    comment: {
      ...thread(id, 1, "Shorter"),
      anchor: {
        kind: "text" as const,
        page: 1,
        quote: id,
        boxes: [{ x, y: 0.3, w: 0.1, h: 0.02 }],
      },
    },
  });
  await act(async () =>
    root.render(
      <PageMarks
        page={1}
        threads={[quoted("a", 0.2), quoted("b", 0.5)]}
        drawing={false}
        onSelect={() => undefined}
        onArea={() => undefined}
      />,
    ),
  );
  const pins = [...host.querySelectorAll<HTMLElement>(".pdf-pin")];
  expect(pins.map((pin) => [pin.style.left, pin.style.getPropertyValue("--pdf-beside")])).toEqual([
    ["100%", "0"],
    ["100%", "1"],
  ]);
});

test("a margin pin's target grows only up and down, as far as the nearest pin in its column lets it; an area's pin doesn't grow", async () => {
  const quoted = (id: string, y: number) => ({
    comment: {
      ...thread(id, 1, "Shorter"),
      anchor: { kind: "text" as const, page: 1, quote: id, boxes: [{ x: 0.2, y, w: 0.1, h: 0 }] },
    },
  });
  const boxed = {
    comment: {
      ...thread("d", 1, "Here"),
      anchor: { kind: "area" as const, page: 1, box: { x: 0.1, y: 0.33, w: 0.2, h: 0.1 } },
    },
  };
  await act(async () =>
    root.render(
      <PageMarks
        page={1}
        // a and b on one line, side by side; c a little below a, in its column.
        threads={[quoted("a", 0.3), quoted("b", 0.3), quoted("c", 0.34), boxed]}
        drawing={false}
        onSelect={() => undefined}
        onArea={() => undefined}
      />,
    ),
  );
  const gaps = [...host.querySelectorAll<HTMLElement>(".pdf-pin")].map((pin) => [
    pin.dataset.on,
    pin.style.getPropertyValue("--pdf-beside"),
    pin.style.getPropertyValue("--pdf-gap"),
  ]);
  expect(gaps).toEqual([
    ["text", "0", "0.04"],
    ["text", "1", ""],
    ["text", "0", "0.04"],
    ["area", "", ""],
  ]);
});

test("margin pins nearer than a pin's own height go side by side, so no two in a column meet", async () => {
  const quoted = (id: string, y: number) => ({
    comment: {
      ...thread(id, 1, "Shorter"),
      anchor: { kind: "text" as const, page: 1, quote: id, boxes: [{ x: 0.2, y, w: 0.1, h: 0 }] },
    },
  });
  const columns = async (lines: number[], height?: number) => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private readonly hear: (entries: unknown[]) => void) {}
        observe() {
          if (height) this.hear([{ contentRect: { height } }]);
        }
        disconnect() {}
      },
    );
    await act(async () =>
      root.render(
        <PageMarks
          key={`${lines}-${height}`}
          page={1}
          threads={lines.map((y, at) => quoted(`t${at}`, y))}
          drawing={false}
          onSelect={() => undefined}
          onArea={() => undefined}
        />,
      ),
    );
    return [...host.querySelectorAll<HTMLElement>(".pdf-pin")].map((pin) =>
      pin.style.getPropertyValue("--pdf-beside"),
    );
  };
  // A page 400 px high: lines 16 px apart are nearer than a pin and its room (22 px).
  expect(await columns([0.3, 0.34, 0.4], 400)).toEqual(["0", "1", "0"]);
  // A chain of near lines takes the first column free of them, not the next one along.
  expect(await columns([0.3, 0.315, 0.33])).toEqual(["0", "1", "0"]);
});

test("following's switch is busy until its change is made", async () => {
  laidOut();
  const followed = reviewed(1, []);
  const run = runOf({
    "workspace.state": {
      ...followed,
      documents: followed.documents.map((each) => ({ ...each, source: "/work/report.pdf" })),
    },
  });
  await draw(run, { view: "review", params: { id: "d1" } }, "View");
  const toggle = () =>
    document.querySelector<HTMLButtonElement>(
      '[role="switch"][aria-label="Update when the file changes"]',
    );
  expect(toggle()?.getAttribute("aria-disabled")).toBeNull();
  await act(async () => toggle()?.click());
  // The library's lane may be busy with a long look: the call waits its turn.
  expect(run.calls.filter((call) => call.member === "setFollowing")).toHaveLength(1);
  expect(toggle()?.getAttribute("aria-disabled")).toBe("true");
  // Pressed again while busy, nothing more is asked.
  await act(async () => toggle()?.click());
  expect(run.calls.filter((call) => call.member === "setFollowing")).toHaveLength(1);
});

test("a place picked in the threads' sidebar says so, so a drawer over the page puts itself away", async () => {
  laidOut();
  Element.prototype.scrollIntoView ??= () => undefined;
  Element.prototype.scrollTo ??= () => undefined;
  const library = reviewed(3, [thread("a", 1, "Shorter")]);
  const changed = {
    ...library,
    documents: library.documents.map((each) => ({
      ...each,
      versions: each.versions.map((version) =>
        version.n === 2 ? { ...version, changed: [1] } : version,
      ),
    })),
  };
  const run = runOf({ "workspace.state": changed });
  const win = await draw(run, { view: "review", params: { id: "d1", version: 2 } }, "View");
  // Picking a thread to answer it stays in the sidebar.
  await act(async () => (document.querySelector(".pdf-thread-body") as HTMLElement).click());
  expect(picks).toHaveLength(0);
  await act(async () => (document.querySelector(".pdf-thread-where") as HTMLElement).click());
  expect(picks).toHaveLength(1);
  // Picking v1's thread moved the window to v1; return to v2 for its changed-page chip.
  await act(async () => win.navigate({ view: "review", params: { id: "d1", version: 2 } }));
  await act(async () => (document.querySelector(".pdf-page-chip") as HTMLElement).click());
  expect(picks).toHaveLength(2);
  await act(async () => (document.querySelector(".pdf-older") as HTMLElement).click());
  expect(picks).toHaveLength(3);
});

test("the selected version stays in the tabs, with its author, note and changed pages in the sidebar", async () => {
  laidOut();
  const initial = reviewed(2, []);
  const state: Library = {
    ...initial,
    documents: initial.documents.map((doc) => ({
      ...doc,
      versions: doc.versions.map((version) =>
        version.n === 2
          ? {
              ...version,
              name: "Editor",
              note: "A clearer ending",
              changed: [1],
            }
          : version,
      ),
    })),
  };
  await draw(runOf({ "workspace.state": state }), { view: "review", params: { id: "d1" } }, "View");
  expect([...host.querySelectorAll('[role="tab"]')].map((el) => el.textContent)).toEqual([
    "v1",
    "v2",
  ]);
  expect(host.textContent?.split("v2")).toHaveLength(2);
  expect(host.textContent).toContain("Editor");
  expect(host.textContent).toContain("A clearer ending");
  expect(
    [...host.querySelectorAll("button")].some(
      (el) => el.title === "Text on page 1 changed since v1",
    ),
  ).toBe(true);
});

test.each([
  { at: "2026-11-08T11:00:00Z" },
  { at: "2026-11-08T11:00:00Z", pickedUp: "2026-11-08T11:01:00Z", pickedUpBy: "Document editor" },
])(
  "a handoff says who has it once beside Stop waiting, and keeps a word in the toolbar",
  async (handoff) => {
    laidOut();
    const initial = reviewed(1, []);
    const state: Library = {
      ...initial,
      documents: initial.documents.map((doc) => ({ ...doc, handoff })),
    };
    await draw(
      runOf({ "workspace.state": state }),
      { view: "review", params: { id: "d1" } },
      "View",
    );
    const line = handoff.pickedUp ? "Document editor is revising it" : "Handed to Matter";
    expect(host.textContent?.split(line)).toHaveLength(2);
    // The toolbar keeps a word where the button was, and names who in its label.
    const kept = host.querySelector(`[role="status"][aria-label="${line}"]`);
    expect(kept?.textContent).toBe(handoff.pickedUp ? "Revising" : "Handed");
    expect(
      [...host.querySelectorAll("button")].some((el) => el.textContent === "Stop waiting"),
    ).toBe(true);
  },
);

test("an older whole-version comment names its version once; an older page comment keeps its version tag", async () => {
  laidOut();
  const state = reviewed(2, [
    { ...thread("all", 1, "Shorter throughout"), anchor: { kind: "version" } },
    thread("page", 1, "This page"),
  ]);
  await draw(runOf({ "workspace.state": state }), { view: "review", params: { id: "d1" } }, "View");
  const names = [...host.querySelectorAll("button")].map((el) => el.textContent);
  expect(names).toContain("·All of v1");
  expect(names.some((name) => name?.endsWith("Page 1v1"))).toBe(true);
});

/** The document `id` as another quark holds it: a pane beside a Code thread
 * (framed by no one but its holder), unless said; where it asks to open
 * PDF's window goes to `opened`. */
async function drawHeld(
  run: ReturnType<typeof runOf>,
  id: string,
  { framed = false, place = "pane" as const } = {},
) {
  const opened: WindowLocation[] = [];
  const Held = ui.gluons?.document;
  if (!Held) throw new Error("PDF offers no document gluon");
  await act(async () =>
    root.render(
      run.window(
        <Suspense fallback={null}>
          <Held
            id={id}
            place={place}
            framed={framed}
            open={(at) => opened.push(at)}
            client={client()}
          />
        </Suspense>,
      ).element,
    ),
  );
  return opened;
}

test("a held document draws its latest version's pages, follows the next one there, and counts it seen", async () => {
  laidOut({ near: true });
  const firstRead = gate<PDFDocumentProxy>();
  const firstDraw = gate<void>();
  const nextRead = gate<PDFDocumentProxy>();
  const nextDraw = gate<void>();
  vi.mocked(pageSizes).mockResolvedValue([{ width: 612, height: 792 }]);
  vi.mocked(loadPdf).mockImplementation((url) =>
    url.endsWith("v1.pdf") ? firstRead.opened : nextRead.opened,
  );
  const run = runOf({ "workspace.state": reviewed(1, []) });
  const page = () => host.querySelector('[data-page="1"]');
  const drawing = () => page()?.querySelector("canvas")?.textContent;
  const seen = () => run.calls.filter((call) => call.member === "seen");
  await drawHeld(run, "d1");
  expect(drawing()).toBeUndefined();
  await act(async () => firstRead.open(pdfDrawn(firstDraw.opened, "Thesis v1")));
  expect(drawing()).toBeUndefined();
  await act(async () => firstDraw.open());
  expect(drawing()).toBe("Thesis v1");
  expect(host.textContent).toContain("v1");
  // An agent publishes v2: it is what shows where the document is held.
  const [doc] = reviewed(2, []).documents;
  if (!doc) throw new Error("No document");
  await run.change("workspace.state", {
    ...reviewed(2, []),
    documents: [{ ...doc, versions: doc.versions.map((each) => ({ ...each, changed: [1] })) }],
  });
  expect(vi.mocked(loadPdf).mock.calls.at(-1)).toEqual(["file:///data/documents/d1/v2.pdf", 1]);
  expect(host.textContent).toContain("v2");
  expect(drawing()).toBe("Thesis v1");
  expect(page()?.hasAttribute("data-selectable")).toBe(false);
  expect(page()?.getAttribute("title")).toBeNull();
  expect(seen()).toEqual([]);
  await act(async () => nextRead.open(pdfDrawn(nextDraw.opened, "Thesis v2")));
  expect(drawing()).toBe("Thesis v1");
  expect(page()?.querySelector(".pdf-text")?.textContent).toBe("");
  expect(page()?.hasAttribute("data-selectable")).toBe(false);
  expect(seen()).toEqual([]);
  await act(async () => nextDraw.open());
  expect(drawing()).toBe("Thesis v2");
  expect(page()?.hasAttribute("data-selectable")).toBe(true);
  expect(page()?.getAttribute("title")).toBe("Text changed since v1");
  expect(seen()).toEqual([
    { service: "workspace", member: "seen", input: { document: "d1", version: 2 } },
  ]);
});

test("a reused holder counts only the document and version drawn there as seen", async () => {
  laidOut({ near: true });
  const read = gate<PDFDocumentProxy>();
  const drawn = gate<void>();
  vi.mocked(pageSizes).mockResolvedValue([{ width: 612, height: 792 }]);
  vi.mocked(loadPdf).mockImplementation((url) =>
    url.includes("/d1/") ? Promise.resolve(pdfDrawn(Promise.resolve(), "Thesis v2")) : read.opened,
  );
  const [first] = reviewed(2, []).documents;
  if (!first) throw new Error("No document");
  const run = runOf({
    "workspace.state": {
      root: "/data",
      followsChecked: true,
      documents: [
        { ...first, seen: 2 },
        {
          ...first,
          id: "d2",
          title: "Lease",
          versions: first.versions.map((each) => ({
            ...each,
            file: `documents/d2/v${each.n}.pdf`,
          })),
        },
      ],
      comments: [],
    },
  });
  const drawing = () => host.querySelector('[data-page="1"] canvas')?.textContent;
  const seen = () => run.calls.filter((call) => call.member === "seen");
  await drawHeld(run, "d1");
  expect(drawing()).toBe("Thesis v2");
  await drawHeld(run, "d2");
  expect(drawing()).toBe("Thesis v2");
  expect(seen()).toEqual([]);
  await act(async () => read.open(pdfDrawn(drawn.opened, "Lease v2")));
  expect(drawing()).toBe("Thesis v2");
  expect(seen()).toEqual([]);
  await act(async () => drawn.open());
  expect(drawing()).toBe("Lease v2");
  expect(seen()).toEqual([
    { service: "workspace", member: "seen", input: { document: "d2", version: 2 } },
  ]);
});

test("a held document opens in PDF from its holder's box, and leaves that to Matter's frame", async () => {
  laidOut();
  const run = runOf({ "workspace.state": reviewed(1, []) });
  const opened = await drawHeld(run, "d1");
  await press("Open in PDF");
  expect(opened).toEqual([{ view: "review", params: { id: "d1" } }]);
  await drawHeld(run, "d1", { framed: true });
  expect(labelled("Open in PDF")).toEqual([]);
});

test("a held document says why its file or a version can't be read, and that it was removed", async () => {
  laidOut({ near: true });
  vi.mocked(pageSizes).mockResolvedValue([{ width: 612, height: 792 }]);
  vi.mocked(loadPdf).mockRejectedValue(new Error("Invalid PDF structure"));
  const [doc] = reviewed(1, []).documents;
  if (!doc) throw new Error("No document");
  const run = runOf({
    "workspace.state": {
      ...reviewed(1, []),
      documents: [{ ...doc, following: true, followProblem: "thesis.pdf isn't a readable PDF." }],
    },
  });
  await drawHeld(run, "d1");
  expect(host.textContent).toContain("thesis.pdf isn't a readable PDF.");
  expect(host.textContent).toContain("The PDF couldn't be drawn.");
  await run.change("workspace.state", {
    root: "/data",
    followsChecked: true,
    documents: [],
    comments: [],
  });
  expect(host.textContent).toContain("This document was removed from PDF.");
});

// —— Away from its computer, and several computers ——

test("away from its computer, a dropped PDF isn't taken: the window says why", async () => {
  const run = runOf({ "workspace.state": library });
  await draw(
    run,
    { view: "library", params: {} },
    "View",
    client({ pathOf: (file: File) => `/Users/sam/${file.name}` }),
    false,
  );
  await drop([new File(["a"], "plan.pdf")]);
  expect(run.calls).toEqual([]);
  expect(host.textContent).toContain(
    "A file from this device can't be given to a document on another computer.",
  );
});

test("away from its computer, the library invites no drop: its welcome and its veil say what a drop can't do", async () => {
  const empty = { ...library, documents: [] };
  for (const here of [true, false]) {
    await draw(
      runOf({ "workspace.state": empty }),
      { view: "library", params: {} },
      "View",
      client(),
      here,
    );
    await act(async () => {
      const event = new Event("dragover", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "dataTransfer", { value: { types: ["Files"], files: [] } });
      document.querySelector(".pdf-library")?.dispatchEvent(event);
    });
    const offered = host.querySelector(".pdf-welcome h1")?.textContent;
    const veil = host.querySelector(".pdf-drop-veil")?.textContent;
    if (here) {
      expect([offered, veil]).toEqual(["Drop a PDF here", "Drop to open"]);
    } else {
      expect([offered, veil]).toEqual([
        "No PDFs yet",
        "A file from this device can't be given to a document on another computer.",
      ]);
    }
  }
});

test("a file chooser that can't open says why in the library", async () => {
  const run = runOf({ "workspace.state": library });
  const pickFile = vi.fn(() =>
    Promise.reject({ code: "CHOOSER_UNAVAILABLE", message: "The file chooser couldn't open." }),
  );
  await draw(run, { view: "library", params: {} }, "View", client({ pickFile }));
  await press("Open a PDF…");
  expect(host.textContent).toContain("The file chooser couldn't open.");
});

test("a followed file shows in its folder at its computer; elsewhere its line is its path, with the kit's Copy", async () => {
  laidOut();
  const showInFolder = vi.fn(async () => undefined);
  const followed = reviewed(1, []);
  const state = {
    ...followed,
    documents: [{ ...followed.documents[0], source: "/work/thesis.pdf" }],
  } as Library;
  await draw(
    runOf({ "workspace.state": state }),
    { view: "review", params: { id: "d1" } },
    "View",
    client({ showInFolder }),
  );
  await act(async () =>
    document.querySelector<HTMLButtonElement>("button.pdf-follow-file")?.click(),
  );
  expect(showInFolder.mock.calls).toEqual([["/work/thesis.pdf"]]);
  await draw(
    runOf({ "workspace.state": state }),
    { view: "review", params: { id: "d1" } },
    "View",
    client({ showInFolder }),
    false,
  );
  expect(document.querySelector("button.pdf-follow-file")).toBeNull();
  expect(document.querySelector(".pdf-follow-path")?.textContent).toBe("/work/thesis.pdf");
  expect(document.querySelector("[aria-label='Copy its path']")).not.toBeNull();
});

test("a followed file that can't be shown in its folder says why", async () => {
  laidOut();
  const showInFolder = vi.fn(() =>
    Promise.reject({ code: "ON_THE_COMPUTER", message: "Its folder shows on that computer." }),
  );
  const followed = reviewed(1, []);
  const state = {
    ...followed,
    documents: [{ ...followed.documents[0], source: "/work/thesis.pdf" }],
  } as Library;
  const run = runOf({ "workspace.state": state });
  await draw(run, { view: "review", params: { id: "d1" } }, "View", client({ showInFolder }));
  await act(async () => document.querySelector<HTMLButtonElement>(".pdf-follow-file")?.click());
  expect(document.body.textContent).toContain("Its folder shows on that computer.");
});

/** A computer running PDF, holding `kept`, as testPeers takes one. */
const computerOf = (name: string, kept: Library) => {
  const run = testWindowPort();
  run.set(pdfService.state, kept);
  return { name, port: run, run };
};

test("with two computers each shelf is named, in the page's order; a card opens and removes on its own computer", async () => {
  // The same documents' IDs on both, under different roots.
  const studio = computerOf("studio", library);
  const tower = computerOf("tower", { ...library, root: "/lab" });
  const peers = testPeers([studio, tower]);
  const win = peers.window(<LibraryPlace client={client()} params={{}} />);
  await act(async () => root.render(win.element));
  expect(
    [...document.querySelectorAll(".matter-computer-name")].map((name) => name.textContent),
  ).toEqual(["studio", "tower"]);
  const towers = document.querySelectorAll(".pdf-cards")[1];
  const inTower = (selector: string) =>
    act(async () => towers?.querySelector<HTMLButtonElement>(selector)?.click());
  await inTower(".pdf-card-open[title='Thesis']");
  expect(win.navigationRequests.at(-1)).toEqual({
    on: "tower",
    how: "navigate",
    view: "review",
    params: { id: "d1" },
  });
  await inTower("[aria-label='Remove Thesis']");
  expect([studio.run.calls, tower.run.calls]).toEqual([[], []]);
  await press("Remove");
  expect(studio.run.calls).toEqual([]);
  expect(tower.run.calls).toEqual([
    { service: "workspace", member: "remove", input: { document: "d1" } },
  ]);
});

test("another computer's card is the plain sheet: a cover is read only from the window's own computer", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  laidOut({ near: true });
  vi.mocked(thumbnail).mockResolvedValue("data:image/png;base64,AAAA");
  const fileUrl = vi.fn((path: string) => `file://${path}`);
  // The same document ID on both, under different roots.
  const studio = computerOf("studio", reviewed(1, []));
  const tower = computerOf("tower", { ...reviewed(1, []), root: "/lab" });
  await act(async () =>
    root.render(
      testPeers([studio, tower]).window(<LibraryPlace client={client({ fileUrl })} params={{}} />)
        .element,
    ),
  );
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(new Set(fileUrl.mock.calls.map(([path]) => path))).toEqual(
    new Set(["/data/documents/d1/v1.pdf"]),
  );
  const covers = [...document.querySelectorAll(".pdf-cards")].map(
    (shelf) => shelf.querySelector(".pdf-paper")?.tagName,
  );
  expect(covers).toEqual(["IMG", "SPAN"]);
  vi.useRealTimers();
  vi.mocked(thumbnail).mockReset();
  vi.mocked(thumbnail).mockImplementation(() => new Promise(() => undefined));
});

test("a cover is read once its card has been near what the shelf shows, in the shelf's order, and kept; one scrolled past isn't read", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const cards = new Map<string, (isIntersecting: boolean) => void>();
  const roots = new Set<unknown>();
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(
        private readonly hear: (entries: unknown[]) => void,
        { root }: { root: unknown },
      ) {
        roots.add(root);
      }
      observe(card: Element) {
        cards.set(card.querySelector(".pdf-card-title")?.textContent ?? "", (isIntersecting) =>
          this.hear([{ isIntersecting }]),
        );
      }
      disconnect() {}
    },
  );
  vi.mocked(thumbnail).mockReset();
  vi.mocked(thumbnail).mockImplementation(async (url) => url);
  const [first] = reviewed(1, []).documents;
  if (!first) throw new Error("no document");
  const shelf: Library = {
    ...reviewed(1, []),
    documents: ["a", "b", "c", "d"].map((id, index) => ({
      ...first,
      id,
      title: id,
      // The newest first: a, b, c, d.
      versions: [
        { ...versionOf(1), at: `2026-11-0${8 - index}T09:00:00Z`, file: `documents/${id}/v1.pdf` },
      ],
    })),
  };
  await act(async () => root.render(libraryOver([computerOf("studio", shelf)])));
  const scroll = (near: boolean, ...titles: string[]) =>
    act(async () => {
      for (const title of titles) cards.get(title)?.(near);
    });
  const wait = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));
  const read = () => vi.mocked(thumbnail).mock.calls.map(([url]) => url.at(-8));
  await wait(1000);
  expect([...roots]).toEqual([document.querySelector(".pdf-computers")]);
  expect(read()).toEqual([]);
  /** The covers arrived show, `widths` wide each, on paper 842 high. */
  const show = (...widths: number[]) =>
    act(async () => {
      for (const [index, cover] of document.querySelectorAll(".pdf-card img").entries()) {
        if ("naturalWidth" in cover && cover.naturalWidth) continue;
        Object.defineProperties(cover, {
          naturalWidth: { value: widths[index] },
          naturalHeight: { value: 842 },
        });
        cover.dispatchEvent(new Event("load"));
      }
    });
  // At the top as it opens, they are read at once.
  await scroll(true, "a", "b");
  await wait(1);
  expect(read()).toEqual(["a", "b"]);
  await show(595, 960);
  (document.querySelector(".pdf-computers") as HTMLElement).scrollTop = 900;
  // c goes by on the way to d, which the connection is lost for.
  vi.mocked(thumbnail).mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await scroll(true, "c");
  await wait(50);
  await scroll(false, "a", "b", "c");
  await scroll(true, "d");
  await wait(1000);
  expect(read()).toEqual(["a", "b", "d"]);
  // Back at the top, what was drawn is there, and nothing is read again.
  await scroll(false, "d");
  await scroll(true, "a", "b");
  await wait(1000);
  expect(read()).toEqual(["a", "b", "d"]);
  expect(document.querySelectorAll(".pdf-card img")).toHaveLength(2);
  // Near d once more, its cover is asked for again.
  await scroll(true, "d");
  await wait(1000);
  expect(read()).toEqual(["a", "b", "d", "d"]);
  await show(595, 960, 612);
  // The one not drawn has the shape of the first that was.
  expect(
    [...document.querySelectorAll<HTMLElement>(".pdf-card")].map((card) =>
      Math.round(Number(card.style.getPropertyValue("--pdf-shape")) * 842),
    ),
  ).toEqual([595, 960, 595, 612]);
  vi.useRealTimers();
  vi.mocked(thumbnail).mockReset();
  vi.mocked(thumbnail).mockImplementation(() => new Promise(() => undefined));
});

/** The library over `computers`, the first the window's own. */
const libraryOver = (computers: Parameters<typeof testPeers>[0]) =>
  testPeers(computers).window(<LibraryPlace client={client()} params={{}} />).element;

test("a computer joining leaves the window's own shelf as it was: an open Remove ask stays", async () => {
  const studio = computerOf("studio", library);
  const tower = computerOf("tower", library);
  await act(async () => root.render(libraryOver([studio, { ...tower, reached: false }])));
  await press("Remove Thesis");
  await act(async () => root.render(libraryOver([studio, tower])));
  expect(document.querySelector("[role=dialog] h2")?.textContent).toMatch(/^Remove Thesis/);
});

test("the library says the newest of what failed: a chooser refused after a PDF that couldn't open", async () => {
  const run = testWindowPort();
  run.fail(pdfService.addFile, { code: "PDF_IO", message: "plan.pdf isn't a readable PDF." });
  run.set(pdfService.state, library);
  const pickFile = vi
    .fn<QuarkClient["pickFile"]>()
    .mockResolvedValueOnce("/work/plan.pdf")
    .mockRejectedValueOnce({
      code: "CHOOSER_UNAVAILABLE",
      message: "The file chooser couldn't open.",
    });
  await act(async () =>
    root.render(
      testPeers([{ name: "studio", port: run }]).window(
        <LibraryPlace client={client({ pickFile })} params={{}} />,
      ).element,
    ),
  );
  await press("Open a PDF…");
  // PDF_IO says its own words, whatever the message.
  const failedToOpen = "The PDF's files couldn't be read or saved.";
  expect(host.textContent).toContain(failedToOpen);
  await press("Open a PDF…");
  expect(host.textContent).toContain("The file chooser couldn't open.");
  expect(host.textContent).not.toContain(failedToOpen);
});

test("a Remove that fails says so on its own card", async () => {
  const run = testWindowPort();
  run.fail(pdfService.remove, { code: "PDF_IO", message: "Thesis couldn't be removed." });
  run.set(pdfService.state, library);
  await act(async () =>
    root.render(
      testPeers([{ name: "studio", port: run }]).window(
        <LibraryPlace client={client()} params={{}} />,
      ).element,
    ),
  );
  await press("Remove Thesis");
  await press("Remove");
  const cardOf = (title: string) =>
    [...document.querySelectorAll(".pdf-card")].find(
      (card) => card.querySelector(".pdf-card-title")?.textContent === title,
    );
  expect(cardOf("Thesis")?.textContent).toContain("The PDF's files couldn't be read or saved.");
  expect(cardOf("Lease")?.textContent).not.toContain("couldn't be read");
});

test("Remove's ask names the computer it removes on while several are listed", async () => {
  const askOn = async (computers: Parameters<typeof testPeers>[0], shelf: number) => {
    await act(async () => root.render(libraryOver(computers)));
    const shelves = [...document.querySelectorAll(".pdf-cards")];
    await act(async () =>
      shelves[shelf]?.querySelector<HTMLButtonElement>("[aria-label='Remove Thesis']")?.click(),
    );
    const title = document.querySelector("[role=dialog] h2")?.textContent;
    await press("Cancel");
    return title;
  };
  const studio = computerOf("studio", library);
  const tower = computerOf("tower", library);
  expect(await askOn([studio, tower], 1)).toBe("Remove Thesis on tower?");
  expect(await askOn([studio], 0)).toBe("Remove Thesis?");
});

test("with one computer no shelf is named", async () => {
  await act(async () =>
    root.render(
      testPeers([computerOf("studio", library)]).window(
        <LibraryPlace client={client()} params={{}} />,
      ).element,
    ),
  );
  expect(document.querySelectorAll(".matter-computer-name")).toHaveLength(0);
  expect(document.querySelectorAll(".pdf-card-open").length).toBeGreaterThan(0);
});

/** What the library over `computers` offers, as its buttons' names. */
const offered = () =>
  [...document.querySelectorAll("button")].map(
    (each) => each.getAttribute("aria-label") ?? (each.title || each.textContent),
  );

test("each computer's heading opens a PDF on it: the window's own from its chooser, another's there", async () => {
  const studio = computerOf("studio", library);
  const tower = computerOf("tower", { ...library, root: "/lab" });
  const pickFile = vi.fn<QuarkClient["pickFile"]>().mockResolvedValue("/work/plan.pdf");
  const peers = testPeers([studio, tower], { views });
  const place = <LibraryPlace client={client({ pickFile })} params={{}} />;
  const win = peers.window(place, { at: { view: "library", params: {} } });
  await act(async () => root.render(win.element));
  expect(offered().filter((name) => name?.includes("Open a PDF"))).toEqual([
    "Open a PDF…",
    "Open a PDF on studio",
    "Open a PDF on tower",
  ]);
  expect(offered()).not.toContain("Run on");

  await press("Open a PDF on tower");
  expect(pickFile).not.toHaveBeenCalled();
  expect(win.navigationRequests).toEqual([
    { on: "tower", how: "navigate", view: "library", params: { choose: true } },
  ]);

  await press("Open a PDF on studio");
  expect(studio.run.calls).toEqual([
    { service: "workspace", member: "addFile", input: { path: "/work/plan.pdf" } },
  ]);
  expect(tower.run.calls).toEqual([]);
});

test("with one computer, away or not, the library is Open a PDF and its cards", async () => {
  const peers = testPeers([computerOf("studio", library)], { views });
  await act(async () =>
    root.render(
      peers.window(<LibraryPlace client={client()} params={{}} />, {
        at: { view: "library", params: {} },
      }).element,
    ),
  );
  const all = ["Open a PDF…", "Thesis", "Remove Thesis", "Lease", "Remove Lease"];
  expect([...offered()].sort()).toEqual([...all].sort());
  await act(async () => void peers.away("studio"));
  expect([...offered()].sort()).toEqual([...all].sort());
});

test("an away computer's PDFs stay as last read and only open; the window's own too", async () => {
  const studio = computerOf("studio", library);
  const tower = computerOf("tower", { ...library, root: "/lab" });
  const peers = testPeers([studio, tower], { views });
  const win = peers.window(<LibraryPlace client={client()} params={{}} />, {
    at: { view: "library", params: {} },
  });
  await act(async () => root.render(win.element));
  const shelf = (at: number) =>
    [...(document.querySelectorAll(".pdf-cards")[at]?.querySelectorAll("button") ?? [])].map(
      (each) => each.getAttribute("aria-label") ?? each.title,
    );
  const alive = [shelf(0), shelf(1)];
  let back = () => {};
  for (const [away, at, reached] of [
    ["tower", 1, "studio"],
    ["studio", 0, "tower"],
  ] as const) {
    await act(async () => {
      back = peers.away(away);
    });
    expect(shelf(at)).toEqual(alive[at]?.filter((name) => !name.startsWith("Remove")));
    expect(shelf(1 - at)).toEqual(alive[1 - at]);
    expect(offered()).not.toContain(`Open a PDF on ${away}`);
    expect(offered()).toContain(`Open a PDF on ${reached}`);
    await act(async () =>
      document
        .querySelectorAll(".pdf-cards")
        [at]?.querySelector<HTMLButtonElement>("[title='Thesis']")
        ?.click(),
    );
    expect(win.navigationRequests.at(-1)).toEqual({
      on: away,
      how: "navigate",
      view: "review",
      params: { id: "d1" },
    });
    await act(async () => back());
  }
  expect([shelf(0), shelf(1)]).toEqual(alive);
});

test("a computer with no PDFs says so only while it is reached", async () => {
  const studio = computerOf("studio", library);
  const tower = computerOf("tower", { ...library, documents: [] });
  const peers = testPeers([studio, tower], { views });
  await act(async () =>
    root.render(
      peers.window(<LibraryPlace client={client()} params={{}} />, {
        at: { view: "library", params: {} },
      }).element,
    ),
  );
  expect(host.textContent).toContain("No PDFs.");
  await act(async () => void peers.away("tower"));
  expect(host.textContent).not.toContain("No PDFs.");
  expect(host.textContent?.split("Can't reach tower now.")).toHaveLength(2);
});
