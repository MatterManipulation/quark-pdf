import {
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import type { Anchor, Box, Comment } from "../src/model.js";
import { boxKey, placed } from "./marks.js";

/** A thread as its marks show it: the comment, and its number in the sidebar. */
export interface Marked {
  comment: Readonly<Comment>;
  number?: number;
}

/**
 * The marks over one page: each thread's highlight or area, with its pin; the
 * anchor being commented on; and, with the area tool, the box being drawn.
 * `extra` goes on top: the selection's button, the composer.
 */
export function PageMarks({
  page,
  threads,
  pending,
  selected,
  drawing,
  onSelect,
  onArea,
  extra,
}: {
  page: number;
  threads: readonly Marked[];
  pending?: Anchor | undefined;
  selected?: string | undefined;
  /** Whether a drag over the page draws an area. */
  drawing: boolean;
  onSelect(comment: string): void;
  onArea(page: number, box: Box): void;
  extra?: ReactNode;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const [dragged, setDragged] = useState<{ from: { x: number; y: number }; box?: Box }>();
  // A second finger, on this page or another, moves the pages: no box is being drawn.
  const drawn = dragged !== undefined;
  useEffect(() => {
    if (!drawn) return;
    const another = (event: PointerEvent) => {
      if (!event.isPrimary) setDragged(undefined);
    };
    window.addEventListener("pointerdown", another, true);
    return () => window.removeEventListener("pointerdown", another, true);
  }, [drawn]);
  const height = useHeight(layer);
  const columns = columnsOf(threads, height ? PIN_PX / height : PIN_ROOM);

  const pointAt = (event: ReactPointerEvent) => {
    const bounds = layer.current?.getBoundingClientRect();
    if (!bounds) return undefined;
    return {
      x: Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width)),
      y: Math.min(1, Math.max(0, (event.clientY - bounds.top) / bounds.height)),
    };
  };

  return (
    <div
      ref={layer}
      className="pdf-marks"
      data-drawing={drawing || undefined}
      onPointerDown={(event) => {
        if (!drawing || !event.isPrimary || event.button !== 0 || event.target !== layer.current)
          return;
        const from = pointAt(event);
        if (!from) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragged({ from });
      }}
      onPointerMove={(event) => {
        if (!dragged) return;
        const to = pointAt(event);
        if (!to) return;
        setDragged({
          from: dragged.from,
          box: {
            x: Math.min(dragged.from.x, to.x),
            y: Math.min(dragged.from.y, to.y),
            w: Math.abs(to.x - dragged.from.x),
            h: Math.abs(to.y - dragged.from.y),
          },
        });
      }}
      onPointerCancel={() => setDragged(undefined)}
      onLostPointerCapture={() => setDragged(undefined)}
      onPointerUp={(event) => {
        if (!dragged) return;
        const bounds = layer.current?.getBoundingClientRect();
        const box = dragged.box;
        setDragged(undefined);
        event.currentTarget.releasePointerCapture(event.pointerId);
        // Big enough to mean something: a few pixels each way at least.
        if (bounds && box && box.w * bounds.width > 8 && box.h * bounds.height > 8)
          onArea(page, box);
      }}
    >
      {threads.map(({ comment, number }, index) => (
        <ThreadMark
          key={comment.id}
          comment={comment}
          {...(number !== undefined ? { number } : {})}
          beside={columns[index]?.beside ?? 0}
          {...(columns[index]?.gap !== undefined ? { gap: columns[index].gap } : {})}
          selected={comment.id === selected}
          onSelect={() => onSelect(comment.id)}
        />
      ))}
      {pending?.kind === "text" &&
        pending.boxes.map((box) => (
          <div key={boxKey(box)} className="pdf-highlight" data-pending="" style={placed(box)} />
        ))}
      {pending?.kind === "area" && (
        <div className="pdf-area" data-pending="" style={placed(pending.box)} />
      )}
      {dragged?.box && <div className="pdf-area" data-pending="" style={placed(dragged.box)} />}
      {extra}
    </div>
  );
}

/** Where a quote's pin is beside its line: the middle of its first line. */
const lineOf = (comment: Readonly<Comment>) => {
  const { anchor } = comment;
  const first = anchor.kind === "text" ? anchor.boxes[0] : undefined;
  return first && first.y + first.h / 2;
};

/** Where each quote's pin goes in the margin: the first column, counted in
 * from the page's edge, where no pin before it is nearer its line than
 * `room` (a fraction of the page's height), so no two in a column meet; and
 * how far the nearest other pin in its column is (`gap`), into half of which
 * its target grows under a finger, never sideways, where the next column is. */
const columnsOf = (
  threads: readonly Marked[],
  room: number,
): readonly { beside: number; gap?: number }[] => {
  const lines = threads.map(({ comment }) => lineOf(comment));
  const beside: number[] = [];
  lines.forEach((line, index) => {
    let column = 0;
    if (line !== undefined)
      while (
        lines
          .slice(0, index)
          .some(
            (other, at) =>
              other !== undefined && beside[at] === column && Math.abs(other - line) < room,
          )
      )
        column += 1;
    beside.push(column);
  });
  return lines.map((line, index) => {
    if (line === undefined) return { beside: 0 };
    const gaps = lines.flatMap((other, at) =>
      at === index || other === undefined || beside[at] !== beside[index]
        ? []
        : [Math.abs(other - line)],
    );
    return gaps.length
      ? { beside: beside[index] ?? 0, gap: Number(Math.min(...gaps).toFixed(4)) }
      : { beside: beside[index] ?? 0 };
  });
};
/** A pin's height and the least room between two, in px: lines nearer than
 * that on the page put their pins side by side. */
const PIN_PX = 22;
/** The same as a fraction of the page's height, until the page is measured. */
const PIN_ROOM = 0.02;

/** The page's height as drawn, once it is measured. */
function useHeight(layer: RefObject<HTMLDivElement | null>) {
  const [height, setHeight] = useState<number>();
  useEffect(() => {
    const drawn = layer.current;
    if (!drawn || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(([entry]) =>
      setHeight(entry?.contentRect.height || undefined),
    );
    watch.observe(drawn);
    return () => watch.disconnect();
  }, [layer]);
  return height;
}

function ThreadMark({
  comment,
  number,
  beside,
  gap,
  selected,
  onSelect,
}: {
  comment: Readonly<Comment>;
  number?: number;
  /** Pins of quotes before it beside the same line. */
  beside: number;
  /** How far the nearest other pin in its column is (`gapOf`). */
  gap?: number;
  selected: boolean;
  onSelect(): void;
}) {
  const { anchor } = comment;
  const state = {
    "data-author": comment.author,
    "data-selected": selected || undefined,
    "data-resolved": comment.status === "resolved" || undefined,
  };
  const first =
    anchor.kind === "text" ? anchor.boxes[0] : anchor.kind === "area" ? anchor.box : undefined;
  // The pin sits at the top right of an area, or of the page for a comment on
  // the page; a quote's, in the page's right margin beside its first line,
  // over none of the page's text.
  const pin = !first
    ? { left: "100%", top: "0%" }
    : anchor.kind === "text"
      ? {
          left: "100%",
          top: `${(first.y + first.h / 2) * 100}%`,
          "--pdf-beside": beside,
          ...(gap !== undefined ? { "--pdf-gap": gap } : {}),
        }
      : { left: `${(first.x + first.w) * 100}%`, top: `${first.y * 100}%` };
  return (
    <>
      {anchor.kind === "text" &&
        anchor.boxes.map((box) => (
          <div key={boxKey(box)} className="pdf-highlight" style={placed(box)} {...state} />
        ))}
      {anchor.kind === "area" && <div className="pdf-area" style={placed(anchor.box)} {...state} />}
      <button
        type="button"
        className="pdf-pin"
        data-on={anchor.kind}
        style={pin}
        {...state}
        aria-label={`Thread ${number ?? ""}: ${comment.body.slice(0, 60)}`}
        title={comment.body.slice(0, 200)}
        onClick={onSelect}
      >
        {number ?? "✓"}
      </button>
    </>
  );
}
