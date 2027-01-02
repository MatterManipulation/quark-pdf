import { problemOf } from "@matter/sdk";
import type { PlaceProps, QuarkClient } from "@matter/sdk/window";
import {
  OnEach,
  useCall,
  useEverywhere,
  useLive,
  useNavigate,
  useUnreached,
} from "@matter/sdk/window";
import {
  ActionMenu,
  Button,
  ConfirmModal,
  Pill,
  ProblemNotice,
  Tooltip,
  useActionMenu,
  useInHand,
  useSidebar,
  WindowDock,
} from "@matter/ui";
import {
  type CSSProperties,
  type RefObject,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { handoffLine, handoffState, type PdfDocument } from "../src/model.js";
import { pdfService } from "../src/service.js";
import { useAsset } from "./assets.js";
import { usePdfDrop } from "./dropping.js";
import { useNear, useStayed } from "./hooks.js";
import { LiveDot, OpenPdfIcon, PlusIcon, TrashIcon } from "./icons.js";
import { thumbnail } from "./pdfjs.js";
import type { views } from "./views.js";
import { When } from "./When.js";

const THUMB_WIDTH = 400;
/** A row's small cover in the hand, sharp on a phone's screen. */
const SMALL_WIDTH = 132;
/** How far from sight, in pixels, a card's cover is read. */
const NEAR = 300;
/** How long, in milliseconds, it is near first on a shelf scrolled down: one
 * scrolled past isn't read, and those at the top are drawn as it opens. */
const STAYED_MS = 150;

/** What failed, as the window says it. */
type Problem = ReturnType<typeof problemOf>;

/** The PDFs being worked on, newest first; a PDF dropped anywhere opens.
 * Each computer running PDF here has a shelf of its own, the window's own
 * first; with any but the window's own listed, each is under its name, with
 * Open a PDF on it while it is reached, and quiet, as last read, while it
 * isn't. A PDF dropped here, or opened from the head, is the window's
 * computer's. In the hand each PDF is a row, and Open a PDF is the bar's; with
 * a document open over it (`behind`), it reads no covers. */
export function LibraryPlace({
  client,
  params,
  behind = false,
}: Omit<PlaceProps<typeof views, "library">, "close"> & { behind?: boolean }) {
  const hand = useInHand();
  const { picked } = useSidebar();
  const navigate = useNavigate<typeof views>();
  const everywhere = useEverywhere(pdfService.state);
  const unreached = useUnreached();
  const isAway = ({ on }: { on: string }) => unreached.some((each) => each.on === on);
  // One PDF opens where it can be read; several stay here, side by side.
  // Why the chooser didn't open, until it does or a PDF is added: the newest
  // of what failed is the one said.
  const [unchosen, setUnchosen] = useState<Problem>();
  const { adding, add, handlers, shown, here } = usePdfDrop(
    client,
    (id) => {
      navigate("review", { id });
      picked();
    },
    () => setUnchosen(undefined),
  );
  const pick = async () => {
    const path = await client.pickFile({ title: "PDF", extensions: ["pdf"] }).then(
      (picked) => {
        setUnchosen(undefined);
        return picked;
      },
      (error: unknown) => {
        setUnchosen(problemOf(error));
        return null;
      },
    );
    if (path) await add([path]);
  };
  // The palette's Open a PDF arrives asking for one: the chooser opens once,
  // and the place drops the ask, so going back here doesn't ask again.
  const chose = useRef(false);
  const choose = params.choose === true;
  const chooseNow = useEffectEvent(() => {
    navigate("library", {});
    void pick();
  });
  useEffect(() => {
    if (!choose) {
      chose.current = false;
      return;
    }
    if (chose.current) return;
    chose.current = true;
    chooseNow();
  }, [choose]);
  // The welcome is for the window's own computer alone, holding none.
  const own = everywhere.find((computer) => computer.own);
  const empty =
    everywhere.length === 1 && own?.read.state === "ready" && own.read.value.documents.length === 0;
  const problem = unchosen ?? adding.problem;
  const shelves = useRef<HTMLDivElement>(null);
  return (
    <div className="pdf-library" {...handlers}>
      {hand && (
        <WindowDock
          label="PDFs"
          lead={{
            label: "Open a PDF…",
            icon: "add",
            busy: adding.busy,
            onSelect: () => void pick(),
          }}
        />
      )}
      {empty && hand ? (
        <p className="pdf-shelf-empty">
          PDFs you open show here. Add comments, then hand one to an agent.
        </p>
      ) : empty ? (
        <div className="pdf-welcome">
          <div className="pdf-welcome-art" aria-hidden="true">
            <span className="pdf-sheet" data-back="" />
            <span className="pdf-sheet">
              <i />
              <i />
              <i data-marked="" />
              <i />
              <b />
            </span>
          </div>
          {/* A drop is offered only where one is taken. */}
          <h1>{here ? "Drop a PDF here" : "No PDFs yet"}</h1>
          <p>Add comments, then hand it to an agent.</p>
          <Button variant="primary" onClick={() => void pick()} disabled={adding.busy}>
            Open a PDF…
          </Button>
        </div>
      ) : (
        <>
          {/* The window's title names the library: its head holds only what it does. */}
          {!hand && (
            <header className="pdf-library-head">
              <Tooltip label="Open a PDF…">
                <Button
                  type="button"
                  onClick={() => void pick()}
                  disabled={adding.busy}
                  icon={<OpenPdfIcon />}
                />
              </Tooltip>
            </header>
          )}
          {/* Each computer's shelf on it, under its name while another is listed. */}
          <div ref={shelves} className="pdf-computers">
            <OnEach
              of={everywhere}
              beside={(computer) =>
                !(hand && computer.own) &&
                !isAway(computer) && (
                  <OpenOn
                    name={computer.name}
                    {...(computer.own && { here: { pick: () => void pick(), busy: adding.busy } })}
                  />
                )
              }
            >
              {(computer) => (
                <Shelf
                  client={client}
                  covers={computer.own}
                  behind={behind}
                  shelves={shelves}
                  away={computer.named && isAway(computer)}
                  {...(computer.named ? { computer: computer.name } : {})}
                />
              )}
            </OnEach>
          </div>
        </>
      )}
      {problem && <ProblemNotice className="pdf-problem" problem={problem} />}
      {shown}
    </div>
  );
}

/** A computer's heading's Open a PDF, on it: the window's own computer's is
 * the head's (`here`); another's opens its library there asking for one, as
 * the palette does. */
function OpenOn({ name, here }: { name: string; here?: { pick(): void; busy: boolean } }) {
  const navigate = useNavigate<typeof views>();
  return (
    <Tooltip label={`Open a PDF on ${name}`}>
      <Button
        type="button"
        size="xs"
        onClick={here?.pick ?? (() => navigate("library", { choose: true }))}
        disabled={here?.busy}
        icon={<PlusIcon />}
      />
    </Tooltip>
  );
}

/** One computer's PDFs, newest first, read and acted on there: a card opens
 * its document on that computer, and Remove asks first, there; while the
 * computer is away (`away`) they are its last read, quiet, and only open. A cover is
 * drawn only on the window's own computer's shelf (`covers`): `client` reads
 * that computer's files, inside an `On` as outside it, and Matter gives a
 * quark no way to read another computer's, so another's card is the plain
 * sheet, never a wrong picture. */
function Shelf({
  client,
  covers,
  behind,
  shelves,
  away,
  computer,
}: {
  client: QuarkClient;
  covers: boolean;
  /** A document is open over it. */
  behind: boolean;
  /** What the shelves scroll in. */
  shelves: RefObject<HTMLElement | null>;
  away: boolean;
  /** The computer it is, while several are listed. */
  computer?: string;
}) {
  const navigate = useNavigate<typeof views>();
  const { picked } = useSidebar();
  const library = useLive(pdfService.state);
  const removing = useCall(pdfService.remove);
  const [removal, setRemoval] = useState<Readonly<PdfDocument>>();
  // Why a Remove failed, said on the card it was asked of.
  const [unremoved, setUnremoved] = useState<{ id: string; problem: Problem }>();
  // A card not drawn yet has the shape of the first cover drawn: on a shelf of
  // one paper size, those in sight stay where they are as others are drawn.
  const [usual, setUsual] = useState<number>();
  const documents = [...library.documents].sort((a, b) =>
    (b.versions.at(-1)?.at ?? b.at).localeCompare(a.versions.at(-1)?.at ?? a.at),
  );
  return (
    <>
      {documents.length === 0 ? (
        !away && <p className="pdf-shelf-empty">No PDFs.</p>
      ) : (
        <ul className="pdf-cards" data-away={away || undefined}>
          {documents.map((doc) => (
            <DocumentCard
              key={doc.id}
              doc={doc}
              root={library.root}
              client={client}
              usual={usual}
              onShape={(shape) => setUsual((first) => first ?? shape)}
              covered={covers}
              behind={behind}
              shelves={shelves}
              onOpen={() => {
                navigate("review", { id: doc.id });
                picked();
              }}
              {...(!away && { onRemove: () => setRemoval(doc) })}
              {...(unremoved?.id === doc.id ? { problem: unremoved.problem } : {})}
            />
          ))}
        </ul>
      )}
      {removal && (
        <RemoveModal
          title={computer ? `${removal.title} on ${computer}` : removal.title}
          onConfirm={() => {
            const { id } = removal;
            setUnremoved(undefined);
            void removing
              .run({ document: id })
              .then((ran) =>
                setUnremoved(!ran.ok && ran.problem ? { id, problem: ran.problem } : undefined),
              );
            setRemoval(undefined);
          }}
          onCancel={() => setRemoval(undefined)}
        />
      )}
    </>
  );
}

/** Asks before a document goes. */
export function RemoveModal({
  title,
  onConfirm,
  onCancel,
}: {
  title: string;
  onConfirm(): void;
  onCancel(): void;
}) {
  return (
    <ConfirmModal
      title={`Remove ${title}?`}
      body="Its versions and comments are deleted. The PDF file itself stays."
      destructive
      confirmLabel="Remove"
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}

function DocumentCard({
  doc,
  root,
  client,
  usual,
  onShape,
  covered,
  behind,
  shelves,
  problem,
  onOpen,
  onRemove,
}: {
  doc: Readonly<PdfDocument>;
  root: string;
  client: QuarkClient;
  /** Its shape until its cover is drawn. */
  usual: number | undefined;
  /** Its cover is drawn, in this shape. */
  onShape(shape: number): void;
  /** Whether its cover can be read here: the window's own computer's. */
  covered: boolean;
  /** A document is open over it: no cover is read until it is left. */
  behind: boolean;
  shelves: RefObject<HTMLElement | null>;
  /** Why its Remove failed. */
  problem?: Problem;
  onOpen(): void;
  /** None while its computer is away. */
  onRemove?: () => void;
}) {
  const hand = useInHand();
  const menu = useActionMenu();
  const latest = doc.versions.at(-1);
  // The first page's width over its height: the card is as wide as its cover's shape.
  const [drawnShape, setDrawnShape] = useState<number>();
  const shape = drawnShape ?? usual;
  // A cover reads its PDF: only a card near does, and one drawn keeps it. One
  // that couldn't be read is asked for again the next time its card is near.
  const card = useRef<HTMLLIElement>(null);
  const near = useStayed(useNear(card, shelves, NEAR), () =>
    shelves.current?.scrollTop ? STAYED_MS : 0,
  );
  const wanted =
    covered && (near || drawnShape) && latest
      ? client.fileUrl(`${root}/${latest.file}`)
      : undefined;
  const [url, setUrl] = useState(wanted);
  if (!behind && url !== wanted) setUrl(wanted);
  // The cover drawn last shows until the latest version's is.
  const cover = useAsset(url, (link) =>
    thumbnail(link, latest?.bytes ?? 0, hand ? SMALL_WIDTH : THUMB_WIDTH),
  );
  const image = cover.kind === "ready" ? cover.value : cover.last;
  const state = doc.handoff
    ? handoffState(doc.handoff)
    : latest && latest.n > doc.seen
      ? "new"
      : undefined;
  return (
    <li
      ref={card}
      className="pdf-card"
      style={shape ? ({ "--pdf-shape": shape } as CSSProperties) : undefined}
    >
      <button
        {...(hand ? menu.target : {})}
        type="button"
        className="pdf-card-open"
        title={doc.title}
        onClick={onOpen}
      >
        <span className="pdf-thumb">
          {image ? (
            <img
              className="pdf-paper"
              src={image}
              alt=""
              onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => {
                setDrawnShape(naturalWidth / naturalHeight);
                onShape(naturalWidth / naturalHeight);
              }}
            />
          ) : (
            <span className="pdf-paper" />
          )}
        </span>
        <span className="pdf-card-title">{doc.title}</span>
        <span className="pdf-card-details">
          <span className="pdf-card-meta">
            {latest ? (
              <>
                v{latest.n} · <When at={latest.at} />
              </>
            ) : (
              "Reading…"
            )}
            {doc.followProblem && doc.following && (
              <span className="pdf-card-problem"> · {doc.followProblem}</span>
            )}
          </span>
          {state && (
            <span className="pdf-card-state">
              {state === "new" ? (
                <Pill variant="accent" size="xs">
                  {/* A first version is a new document, not a new version of one. */}
                  {latest && latest.n > 1 ? "New version" : "New"}
                </Pill>
              ) : (
                <>
                  <LiveDot state={state} />
                  {doc.handoff && handoffLine(doc.handoff)}
                </>
              )}
            </span>
          )}
        </span>
      </button>
      {/* In the hand a hold opens it, and the open document's own "…" has the same. */}
      {hand && (
        <ActionMenu
          menu={menu}
          label={`Options for ${doc.title}`}
          name={doc.title}
          groups={[
            [{ label: "Open", icon: "read", onSelect: onOpen }],
            onRemove
              ? [{ label: "Remove…", icon: "delete", danger: true, onSelect: onRemove }]
              : [],
          ]}
        />
      )}
      {onRemove && !hand && (
        <Tooltip label="Remove">
          <Button
            type="button"
            className="pdf-card-remove"
            aria-label={`Remove ${doc.title}`}
            onClick={onRemove}
            size="sm"
            icon={<TrashIcon />}
          />
        </Tooltip>
      )}
      {problem && <ProblemNotice className="pdf-card-problem-notice" problem={problem} />}
    </li>
  );
}
