import { useInHand } from "@matter/ui";
import { type CSSProperties, Fragment, type ReactNode, type RefObject } from "react";
import type { LoadedPdf } from "./hooks.js";
import { PageView } from "./PageView.js";
import { useKeptPlace } from "./scrolling.js";

/** A version as drawn: its number and its read PDF. */
interface Side {
  n: number;
  pdf: LoadedPdf;
}

interface PagesProps {
  current: Side;
  /** The version before, beside it when comparing: its pages once it is
   * read, or why it couldn't be. */
  before: { n: number; pdf: LoadedPdf | undefined; problem?: string } | undefined;
  scale: number;
  gutter: number;
  /** What scrolls the pages: each is drawn only near what it shows. */
  root: RefObject<HTMLElement | null>;
  /** Whether the current version's text can be selected. */
  selectable: boolean;
  /** Two fingers move the pages: nothing more is drawn until they lift. */
  paused?: boolean;
  /** Pages whose text changed since the version before. */
  changed: ReadonlySet<number>;
  /** Whether a page is being commented on or has text selected. */
  active(page: number): boolean;
  onCanvas(page: number, canvas: HTMLCanvasElement | null): void;
  /** What goes over a page of the current version: its threads and marks. */
  marks(page: number): ReactNode;
}

/** A version's pages, with the version before beside them when comparing. */
export function Pages({
  current,
  before,
  scale,
  gutter,
  root,
  selectable,
  paused = false,
  changed,
  active,
  onCanvas,
  marks,
}: PagesProps) {
  // In the hand the version before is over each page, not beside it.
  useKeptPlace(root, useInHand() && before !== undefined);
  const sizes = current.pdf.sizes;
  const beforeSizes = before?.pdf?.sizes ?? [];
  const pageCount = Math.max(sizes.length, beforeSizes.length);
  return (
    <div
      className="pdf-pages"
      data-compare={before ? "" : undefined}
      style={{ "--pdf-gutter": `${gutter}px` } as CSSProperties}
    >
      {before && (
        <>
          <div className="pdf-column-label">
            v{before.n}
            {before.problem && <span className="pdf-column-problem"> {before.problem}</span>}
          </div>
          <div className="pdf-column-label" data-current="">
            v{current.n}
          </div>
        </>
      )}
      {Array.from({ length: pageCount }, (_, index) => index + 1).map((page) => {
        const size = sizes[page - 1];
        const beforeSize = beforeSizes[page - 1];
        return (
          <Fragment key={page}>
            {before &&
              (beforeSize && before.pdf ? (
                <PageView
                  pdf={before.pdf.pdf}
                  number={page}
                  size={beforeSize}
                  scale={scale}
                  root={root}
                  selectable={false}
                  paused={paused}
                  data-side="before"
                  data-version={`v${before.n}`}
                />
              ) : (
                <div className="pdf-no-page" />
              ))}
            {size ? (
              <PageView
                pdf={current.pdf.pdf}
                number={page}
                size={size}
                scale={scale}
                root={root}
                selectable={selectable}
                paused={paused}
                data-side="current"
                data-version={`v${current.n}`}
                data-changed={changed.has(page) || undefined}
                data-active={active(page) || undefined}
                {...(changed.has(page) ? { title: `Text changed since v${current.n - 1}` } : {})}
                onCanvas={onCanvas}
              >
                {marks(page)}
              </PageView>
            ) : (
              <div className="pdf-no-page" />
            )}
          </Fragment>
        );
      })}
    </div>
  );
}
