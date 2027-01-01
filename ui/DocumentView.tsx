import type { Navigate, PlaceProps } from "@matter/sdk/window";
import { useCall, useLive, useNavigate, useWindowName } from "@matter/sdk/window";
import {
  Button,
  ListState,
  ProblemNotice,
  SidebarLayout,
  useWindowKeys,
  type WindowActionList,
  WindowActions,
} from "@matter/ui";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type Library,
  type PdfDocument,
  pageOf,
  readingOrder,
  type Version,
} from "../src/model.js";
import { pdfService } from "../src/service.js";
import { usePdfDrop } from "./dropping.js";
import { usePdf, useWidth } from "./hooks.js";
import { gutterFor, sidebarWidth } from "./layout.js";
import { snapshot, themeColor } from "./marks.js";
import { PageExtra, type Pending } from "./PageExtra.js";
import { type Marked, PageMarks } from "./PageMarks.js";
import { Pages } from "./Pages.js";
import { useScrolling } from "./scrolling.js";
import { useSelection } from "./selection.js";
import { Threads } from "./Threads.js";
import { type Tool, Toolbar } from "./Toolbar.js";
import type { views } from "./views.js";
import { fitScale, useZoom } from "./zoom.js";

type Props = PlaceProps<typeof views, "review">;
const unchanged: ReadonlySet<number> = new Set();

export function DocumentPlace(props: Props) {
  const { params } = props;
  const navigate = useNavigate<typeof views>();
  const library = useLive(pdfService.state);
  // A PDF dropped here opens as a document of its own, as in the library.
  const dropping = usePdfDrop(props.client, (id) => navigate("review", { id }));
  const doc = library.documents.find((each) => each.id === params.id);
  // The window's tab, its title bar and agents read it as the document it shows.
  useWindowName(doc?.title);
  if (!doc)
    return (
      <ListState>
        That document is gone.{" "}
        <Button size="sm" onClick={() => navigate("library", {})}>
          All PDFs
        </Button>
      </ListState>
    );
  const latest = doc.versions.at(-1);
  if (!latest) return <ListState tone="loading">Reading it…</ListState>;
  return (
    <Measured dropping={dropping}>
      {(room) => (
        <Workspace
          {...props}
          navigate={navigate}
          library={library}
          doc={doc}
          latest={latest}
          room={room}
        />
      )}
    </Measured>
  );
}

/** Lays its children out once the window's width is known, so the sidebar
 * has its width from the start rather than sliding to it; a drop anywhere on
 * it goes to `dropping`. */
function Measured({
  dropping,
  children,
}: {
  dropping: ReturnType<typeof usePdfDrop>;
  children(width: number): ReactNode;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const width = useWidth(frame);
  return (
    <div ref={frame} className="pdf-frame" {...dropping.handlers}>
      {dropping.shown}
      <div className="pdf-frame-body">{width !== undefined && children(width)}</div>
    </div>
  );
}

function Workspace({
  library,
  doc,
  latest,
  client,
  params,
  navigate,
  room,
}: Props & {
  navigate: Navigate<typeof views>;
  library: Readonly<Library>;
  doc: Readonly<PdfDocument>;
  latest: Readonly<Version>;
  room: number;
}) {
  const commenting = useCall(pdfService.comment);
  const replying = useCall(pdfService.reply);
  const handing = useCall(pdfService.handOff);
  const takingBack = useCall(pdfService.takeBack);
  const following = useCall(pdfService.setFollowing);
  const seeing = useCall(pdfService.seen);
  const problem =
    commenting.problem ??
    replying.problem ??
    // An agent gone, once saved so, is said where Hand to is, with what to do instead.
    (handing.problem?.code === "AGENT_GONE" && doc.agent?.gone ? undefined : handing.problem) ??
    takingBack.problem ??
    following.problem;

  const [pending, setPending] = useState<Pending>();
  // Following the latest, unless a version is asked for; a comment being
  // written holds its version, so a new one arriving doesn't take the page away.
  const viewingNumber = params.version ?? pending?.version ?? latest.n;
  const viewing = doc.versions.find((version) => version.n === viewingNumber) ?? latest;
  const comparing = params.compare === true;
  const before = comparing
    ? doc.versions.find((version) => version.n === viewing.n - 1)
    : undefined;
  const fileUrl = (version: Readonly<Version>) => client.fileUrl(`${library.root}/${version.file}`);
  const current = usePdf(fileUrl(viewing), viewing.bytes);
  const previous = usePdf(before ? fileUrl(before) : undefined, before?.bytes);
  // What was read for another link shows until this one's is, so there is no
  // blank flash between versions; but as a still picture, since it isn't the
  // version named: nothing on it is marked, selected or commented on.
  const currentPdf = current.kind === "ready" ? current.value : current.last;
  const isCurrent = current.kind === "ready";
  // The version before shows once it is read, or why it can't be; never another's pages.
  const previousPdf = previous.kind === "ready" ? previous.value : undefined;

  const desk = useRef<HTMLDivElement>(null);
  /** The version shown, among every document's: what is selected, and what is drawn, is of one. */
  const shown = `${doc.id}/${viewing.n}`;
  const [selection, setSelection] = useSelection(desk, shown);
  const measured = useWidth(desk);
  const deskWidth = measured ?? 800;
  const [tool, setTool] = useState<Tool>("text");
  const [selected, setSelected] = useState<string>();
  const canvases = useRef(new Map<number, HTMLCanvasElement>());

  const comments = useMemo(
    () => library.comments.filter((comment) => comment.document === doc.id).sort(readingOrder),
    [library.comments, doc.id],
  );
  // This version's open threads, numbered in reading order, as the sidebar lists them.
  const numbers = useMemo(
    () =>
      new Map(
        comments
          .filter((comment) => comment.version === viewing.n && comment.status === "open")
          .map((comment, index) => [comment.id, index + 1]),
      ),
    [comments, viewing.n],
  );
  const marksOn = (page: number): Marked[] =>
    comments
      .filter(
        (comment) =>
          comment.version === viewing.n &&
          pageOf(comment.anchor) === page &&
          (comment.status === "open" || comment.id === selected),
      )
      .map((comment) => ({
        comment,
        ...(numbers.has(comment.id) ? { number: numbers.get(comment.id) } : {}),
      }));

  const sizes = currentPdf?.sizes ?? [];
  const beforeSizes = before ? (previousPdf?.sizes ?? []) : [];
  const widest = Math.max(1, ...sizes.map((size) => size.width));
  // Until the version before is read, its pages are taken to be as wide as
  // these: the scale doesn't jump when it arrives.
  const widestBefore = before
    ? Math.max(1, ...(previousPdf ? beforeSizes : sizes).map((size) => size.width))
    : 0;
  // Both sides read: what scrolling to a place needs.
  const drawn = Boolean(measured && isCurrent && (!before || previous.kind !== "loading"));
  const gutter = gutterFor(deskWidth);
  const { zoom, scale, zoomTo } = useZoom(
    desk,
    fitScale(deskWidth - gutter * (before ? 3 : 2), widest + widestBefore),
  );

  // The person has seen the latest once a page of it is drawn for them.
  const [pageDrawnOf, setPageDrawnOf] = useState<string>();
  useEffect(() => {
    if (pageDrawnOf === shown && viewing.n === latest.n && doc.seen < latest.n)
      void seeing.run({ document: doc.id, version: latest.n });
  }, [pageDrawnOf, shown, viewing.n, latest.n, doc.seen, doc.id, seeing.run]);

  /** Moves the window to a version (the latest, following new ones, for
   * undefined), comparing or not, as it is unless said. */
  const goToVersion = useCallback(
    (n: number | undefined, compare = comparing) => {
      setSelection(undefined);
      // A comment being written is about the page it was started on.
      if ((n ?? latest.n) !== viewing.n) setPending(undefined);
      navigate("review", {
        id: doc.id,
        ...(n !== undefined && n !== latest.n ? { version: n } : {}),
        ...(compare ? { compare } : {}),
      });
    },
    [navigate, latest.n, doc.id, comparing, viewing.n, setSelection],
  );
  // Comparing is the window's own action, in its header beside the title.
  const headerActions = useMemo<WindowActionList | undefined>(
    () =>
      viewing.n > 1
        ? [
            {
              label: `Compare with v${viewing.n - 1}`,
              icon: "splitVertical",
              pressed: comparing,
              onSelect: () => goToVersion(params.version, !comparing),
            },
          ]
        : undefined,
    [viewing.n, comparing, goToVersion, params.version],
  );

  const { scrollTo, scrollToComment, scrollOnceDrawn } = useScrolling(
    desk,
    gutter,
    drawn,
    params.page,
  );

  const select = (id: string | undefined) => {
    setSelected(id);
    if (id === undefined) return;
    const comment = comments.find((each) => each.id === id);
    if (!comment) return;
    if (comment.version !== viewing.n) {
      scrollOnceDrawn(comment);
      goToVersion(comment.version);
    } else scrollToComment(comment);
  };

  const startComment = useCallback(() => {
    if (!selection) return;
    setPending({
      version: viewing.n,
      anchor: {
        kind: "text",
        page: selection.page,
        quote: selection.quote,
        boxes: selection.boxes,
      },
    });
    setSelection(undefined);
    window.getSelection()?.removeAllRanges();
  }, [selection, viewing.n, setSelection]);

  // Keys pressed in this window only: C comments on the selection, Escape lets go.
  useWindowKeys((event) => {
    if (event.key === "Escape") {
      if (pending) setPending(undefined);
      else if (selection) window.getSelection()?.removeAllRanges();
      else setSelected(undefined);
    } else if (
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      event.key.toLowerCase() === "c" &&
      selection
    ) {
      event.preventDefault();
      startComment();
    }
  });

  const submit = async (body: string) => {
    if (!pending) return false;
    const page = pageOf(pending.anchor);
    const canvas = page !== undefined ? canvases.current.get(page) : undefined;
    const picture =
      canvas && desk.current
        ? snapshot(canvas, pending.anchor, themeColor(desk.current, "--matter-accent"))
        : undefined;
    const made = await commenting.run({
      document: doc.id,
      version: pending.version,
      anchor: pending.anchor,
      body,
      ...(picture ? { snapshot: picture } : {}),
    });
    if (!made.ok) return false;
    // Not selected for the person: a thread's Reply box is theirs to open.
    setPending(undefined);
    return true;
  };

  const changed = new Set(viewing.changed ?? []);
  const pendingPage = pending ? pageOf(pending.anchor) : undefined;

  const sidebar = (
    <Threads
      doc={doc}
      viewing={viewing}
      latest={latest}
      threads={comments}
      numbers={numbers}
      selected={selected}
      busy={commenting.busy || replying.busy}
      switching={following.busy}
      actions={{
        select,
        reply: async (comment, body) => (await replying.run({ comment, body })).ok,
        note: async (body) => {
          const made = await commenting.run({
            document: doc.id,
            version: viewing.n,
            anchor: { kind: "version" },
            body,
          });
          return made.ok;
        },
        takeBack: () => void takingBack.run({ document: doc.id }),
        goToVersion,
        goToPage: (page) => scrollTo(page),
        showFile: (path) => client.showInFolder(path),
        setFollowing: (on) => void following.run({ document: doc.id, following: on }),
      }}
    />
  );

  return (
    <SidebarLayout width={sidebarWidth(room)} sidebar={sidebar}>
      {headerActions && <WindowActions actions={headerActions} />}
      <div className="pdf-doc">
        <Toolbar
          doc={doc}
          viewing={viewing.n}
          onVersion={goToVersion}
          tool={tool}
          onTool={(value) => {
            setTool(value);
            setSelection(undefined);
          }}
          zoom={zoom}
          scale={scale}
          onZoom={zoomTo}
          handing={handing.busy}
          asked={comments.some((comment) => comment.status === "open")}
          onHand={(choice) => void handing.run({ document: doc.id, ...choice })}
        />
        {problem && <ProblemNotice className="pdf-problem" problem={problem} />}
        <div ref={desk} className="pdf-desk" data-tool={tool}>
          {current.kind === "failed" ? (
            <ListState className="pdf-desk-state" tone="danger">
              {current.problem.message}
            </ListState>
          ) : !currentPdf || measured === undefined ? (
            <ListState className="pdf-desk-state" tone="loading">
              Opening v{viewing.n}…
            </ListState>
          ) : (
            <Pages
              before={
                before && {
                  n: before.n,
                  pdf: previousPdf,
                  ...(previous.kind === "failed" ? { problem: previous.problem.message } : {}),
                }
              }
              current={{ n: viewing.n, pdf: currentPdf }}
              scale={scale}
              gutter={gutter}
              root={desk}
              selectable={isCurrent && tool === "text"}
              changed={isCurrent ? changed : unchanged}
              active={(page) => isCurrent && (pendingPage === page || selection?.page === page)}
              onCanvas={(number, canvas) => {
                if (canvas) canvases.current.set(number, canvas);
                else canvases.current.delete(number);
                // A page draws the PDF it was given: the named version's, once that is read.
                if (canvas && isCurrent) setPageDrawnOf(shown);
              }}
              marks={(page) =>
                isCurrent && (
                  <PageMarks
                    page={page}
                    threads={marksOn(page)}
                    pending={pendingPage === page ? pending?.anchor : undefined}
                    selected={selected}
                    drawing={tool === "area" && !pending}
                    onSelect={select}
                    onArea={(at, box) =>
                      setPending({ version: viewing.n, anchor: { kind: "area", page: at, box } })
                    }
                    extra={
                      <PageExtra
                        page={page}
                        pending={pending}
                        selection={selection}
                        busy={commenting.busy}
                        onSubmit={submit}
                        onCancel={() => setPending(undefined)}
                        onComment={startComment}
                      />
                    }
                  />
                )
              }
            />
          )}
        </div>
      </div>
    </SidebarLayout>
  );
}
