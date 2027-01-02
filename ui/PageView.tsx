import { useInHand } from "@matter/ui";
import type { TextLayer } from "pdfjs-dist";
import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { pdfjs } from "./carried-pdfjs.js";
import { useNear } from "./hooks.js";
import type { PDFDocumentProxy } from "./pdfjs.js";
import { textZoom } from "./text-zoom.js";

/** The most pixels one page's canvas holds: past it, a sharper page costs
 * more memory than it shows. */
const MAX_PIXELS = 16_000_000;
/** The same on a phone, which has less memory for them. */
const MAX_PIXELS_IN_HAND = 8_000_000;

/**
 * One page: drawn on a canvas at the screen's resolution once it is near
 * where the person reads, its drawing let go once it is far; with the text
 * layer over it, to select from, and whatever marks `children` puts on top.
 * While it still shows another PDF's drawing (the version before, until this
 * one's is drawn), that drawing is a still picture: its text is gone, and
 * nothing is marked or selected on it, since none of it is this PDF's.
 */
export function PageView({
  pdf,
  number,
  size,
  scale,
  root,
  selectable,
  paused = false,
  onCanvas,
  children,
  ...rest
}: {
  pdf: PDFDocumentProxy;
  number: number;
  size: { width: number; height: number };
  scale: number;
  root: RefObject<HTMLElement | null>;
  selectable: boolean;
  /** Under two fingers: what is drawn stays, and nothing more is. */
  paused?: boolean;
  onCanvas?(number: number, canvas: HTMLCanvasElement | null): void;
  children?: ReactNode;
  "data-changed"?: boolean;
  "data-side"?: string;
  "data-active"?: boolean;
  /** The version it is of, where the page says so. */
  "data-version"?: string;
  title?: string;
}) {
  const element = useRef<HTMLDivElement>(null);
  const drawing = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const isNear = useNear(element, root);
  const [near, setNear] = useState(isNear);
  if (!paused && near !== isNear) setNear(isNear);
  const most = useInHand() ? MAX_PIXELS_IN_HAND : MAX_PIXELS;
  /** Tells the page's owner of its canvas, as the owner is now. */
  const reported = useEffectEvent((canvas: HTMLCanvasElement | null) => onCanvas?.(number, canvas));
  /** The PDF whose drawing the canvas holds, while it holds one: for the
   * effect below as it is (`drawnOf`), and for what is drawn over it (`shown`). */
  const drawnOf = useRef<PDFDocumentProxy>(undefined);
  const [shown, setShown] = useState<PDFDocumentProxy>();
  const stale = shown !== undefined && shown !== pdf;

  useEffect(() => {
    const holder = drawing.current;
    if (!holder) return;
    const holds = (of: PDFDocumentProxy | undefined) => {
      drawnOf.current = of;
      setShown(of);
    };
    /** Lets the drawing and its text go, and with them most of the page's memory. */
    const clear = () => {
      const canvas = holder.querySelector("canvas");
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
        holder.replaceChildren();
        reported(null);
      }
      text.current?.replaceChildren();
      holds(undefined);
    };
    if (!near) {
      // Far from view.
      clear();
      return;
    }
    // Another PDF's text isn't this one's to select, though its drawing stays
    // until this one's is whole.
    if (drawnOf.current !== undefined && drawnOf.current !== pdf) text.current?.replaceChildren();
    let cancelled = false;
    let task: { cancel(): void } | undefined;
    let layer: TextLayer | undefined;
    (async () => {
      const page = await pdf.getPage(number);
      if (cancelled) return;
      const viewport = page.getViewport({ scale });
      const ratio = Math.min(
        window.devicePixelRatio || 1,
        Math.sqrt(most / (viewport.width * viewport.height)),
      );
      const canvas = window.document.createElement("canvas");
      canvas.width = Math.floor(viewport.width * ratio);
      canvas.height = Math.floor(viewport.height * ratio);
      const render = page.render({
        canvas,
        viewport,
        ...(ratio !== 1 ? { transform: [ratio, 0, 0, ratio, 0, 0] } : {}),
      });
      task = render;
      await render.promise;
      if (cancelled) return;
      // The new drawing replaces the old once it is whole: zooming never blanks the page.
      holder.replaceChildren(canvas);
      holds(pdf);
      reported(canvas);
      const container = text.current;
      if (!container) return;
      const fresh = window.document.createElement("div");
      fresh.className = "textLayer";
      fresh.style.setProperty("--pdf-text-zoom", `${textZoom()}`);
      const { TextLayer } = await pdfjs();
      if (cancelled) return;
      layer = new TextLayer({
        textContentSource: page.streamTextContent({
          includeMarkedContent: true,
          disableNormalization: true,
        }),
        container: fresh,
        viewport,
      });
      await layer.render();
      if (!cancelled) container.replaceChildren(fresh);
    })().catch((error: unknown) => {
      if (cancelled || (error as { name?: string })?.name === "RenderingCancelledException") return;
      console.warn(`Page ${number} couldn't be drawn`, error);
      // What it showed before isn't this PDF: an undrawn page is plain paper.
      clear();
    });
    return () => {
      cancelled = true;
      task?.cancel();
      layer?.cancel();
    };
  }, [near, pdf, number, scale, most]);

  // pdf.js keeps what it drew a page from, a scan's whole picture too, until
  // it is told the page is done with: once it is far, or the window is closed.
  // A drawing of it still under way, here or in another window, ends first.
  useEffect(() => {
    if (!near) return;
    return () =>
      void pdf.getPage(number).then(
        (page) => page.cleanup(),
        // The PDF is closed, and all its pages with it.
        () => undefined,
      );
  }, [near, pdf, number]);

  return (
    <div
      ref={element}
      className="pdf-page"
      data-page={number}
      data-selectable={(selectable && !stale) || undefined}
      style={
        {
          width: `${size.width * scale}px`,
          height: `${size.height * scale}px`,
          "--total-scale-factor": scale,
        } as CSSProperties
      }
      {...rest}
    >
      <div ref={drawing} className="pdf-drawing" />
      <div ref={text} className="pdf-text" />
      {!stale && children}
    </div>
  );
}
