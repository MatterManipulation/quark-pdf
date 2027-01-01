import type { Anchor, Box } from "../src/model.js";
import { mergeLines } from "../src/quotes.js";
import { repairText } from "../src/text.js";

const clamp = (value: number) => Math.min(1, Math.max(0, value));

/** A box on `page` (a rectangle on screen) as fractions of the page, cut to it. */
export function boxOn(
  page: DOMRect,
  rect: { left: number; top: number; right: number; bottom: number },
): Box | undefined {
  const x = clamp((rect.left - page.left) / page.width);
  const y = clamp((rect.top - page.top) / page.height);
  const w = clamp((rect.right - page.left) / page.width) - x;
  const h = clamp((rect.bottom - page.top) / page.height) - y;
  return w > 0.001 && h > 0.001 ? { x, y, w, h } : undefined;
}

/** What a selection covers on a page: the text, and a box per line. */
export function selectionOn(
  range: Range,
  page: HTMLElement,
): { quote: string; boxes: Box[] } | undefined {
  const bounds = page.getBoundingClientRect();
  const lines = [...range.getClientRects()]
    // The text layer's end marker and other blocks cover far more than a line.
    .filter((rect) => rect.width > 0.5 && rect.height > 0.5 && rect.height < bounds.height * 0.15)
    .flatMap((rect) => boxOn(bounds, rect) ?? []);
  const quote = quoteOf(range);
  if (!quote || !lines.length) return undefined;
  return { quote: quote.slice(0, 4000), boxes: mergeLines(lines).slice(0, 400) };
}

/** The text of `range` as it reads: pdf.js ends each line of its text layer
 * with a `<br>`, which a range's own text drops, joining the words either side
 * ("are" and "let." became "arelet."); each one is a space here. */
export function quoteOf(range: Range): string {
  const copy = range.cloneContents();
  for (const lineEnd of copy.querySelectorAll("br")) lineEnd.replaceWith(" ");
  return repairText(copy.textContent ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The one box around all of `boxes`. */
export function around(boxes: readonly Box[]): Box | undefined {
  if (!boxes.length) return undefined;
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.w));
  const bottom = Math.max(...boxes.map((box) => box.y + box.h));
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** A span of at least `least`, around [from, to], kept within 0 to 1. */
function widen(from: number, to: number, pad: number, least: number): [number, number] {
  let start = from - pad;
  let end = to + pad;
  if (end - start < least) {
    const middle = (start + end) / 2;
    start = middle - least / 2;
    end = middle + least / 2;
  }
  if (start < 0) [start, end] = [0, Math.min(1, end - start)];
  if (end > 1) [start, end] = [Math.max(0, start - (end - 1)), 1];
  return [start, end];
}

/** Small text stays easy to read at this, in far fewer bytes than a PNG's. */
const SNAPSHOT_QUALITY = 0.85;

/** A colour of the person's theme, as the canvas reads one: the computed
 * value of a CSS variable on `element`. */
export function themeColor(element: Element, variable: string): string {
  const probe = window.document.createElement("span");
  probe.style.color = `var(${variable})`;
  element.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
}

/**
 * The marked part of a page as the person saw it, for agents: the drawn page
 * around the anchor, with room for its context, and the mark over it. A
 * base64 JPEG, so an answer holds many, or undefined for an anchor with no
 * place on the page.
 */
export function snapshot(
  canvas: HTMLCanvasElement,
  anchor: Anchor,
  color: string,
): string | undefined {
  const boxes = anchor.kind === "text" ? anchor.boxes : anchor.kind === "area" ? [anchor.box] : [];
  const bound = around(boxes);
  if (!bound || !canvas.width || !canvas.height) return undefined;
  const [left, right] = widen(bound.x, bound.x + bound.w, 0.04, 0.75);
  const [top, bottom] = widen(bound.y, bound.y + bound.h, 0.04, 0.16);
  const source = {
    x: left * canvas.width,
    y: top * canvas.height,
    w: (right - left) * canvas.width,
    h: (bottom - top) * canvas.height,
  };
  const scale = Math.min(1, 1200 / source.w, 1500 / source.h);
  const out = window.document.createElement("canvas");
  out.width = Math.max(1, Math.round(source.w * scale));
  out.height = Math.max(1, Math.round(source.h * scale));
  const context = out.getContext("2d");
  if (!context) return undefined;
  context.drawImage(canvas, source.x, source.y, source.w, source.h, 0, 0, out.width, out.height);
  const place = (box: Box) => ({
    x: ((box.x - left) / (right - left)) * out.width,
    y: ((box.y - top) / (bottom - top)) * out.height,
    w: (box.w / (right - left)) * out.width,
    h: (box.h / (bottom - top)) * out.height,
  });
  context.fillStyle = color;
  context.strokeStyle = color;
  if (anchor.kind === "text") {
    context.globalAlpha = 0.3;
    for (const box of boxes) {
      const { x, y, w, h } = place(box);
      context.fillRect(x, y, w, h);
    }
  } else {
    const { x, y, w, h } = place(bound);
    context.globalAlpha = 0.12;
    context.fillRect(x, y, w, h);
    context.globalAlpha = 1;
    context.lineWidth = Math.max(2, out.width / 400);
    context.strokeRect(x, y, w, h);
  }
  return out.toDataURL("image/jpeg", SNAPSHOT_QUALITY).split(",")[1];
}

/** Where a box sits on its page, for an element over it. */
/** A box's key among a mark's boxes: where it is, as no two lines of a passage share it. */
export const boxKey = (box: Box) => `${box.x} ${box.y} ${box.w} ${box.h}`;

export const placed = (box: Box) => ({
  left: `${box.x * 100}%`,
  top: `${box.y * 100}%`,
  width: `${box.w * 100}%`,
  height: `${box.h * 100}%`,
});
