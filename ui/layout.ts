/** How a document's window shares out its width. A narrow one (half the
 * screen, beside a conversation) keeps its pages as large as it can. */

/** The sidebar's width in a wide window. It is the width until the person
 * drags the sidebar's edge, and again after they double-click it; Matter keeps
 * a dragged one. A narrow window starts it narrower, so its pages stay large. */
export const SIDEBAR_MOST = 312;
/** The least its threads still read well in. */
export const SIDEBAR_LEAST = 224;
/** In between, its share of the window. */
const SIDEBAR_SHARE = 0.38;

export function sidebarWidth(window: number): number {
  return Math.round(Math.min(SIDEBAR_MOST, Math.max(SIDEBAR_LEAST, window * SIDEBAR_SHARE)));
}

const GUTTER = 28;
const NARROW_GUTTER = 14;
/** A desk narrower than this keeps the slimmer margin around its pages. */
const NARROW_DESK = 480;

/** The margin around the pages, and between them side by side. */
export function gutterFor(desk: number): number {
  return desk < NARROW_DESK ? NARROW_GUTTER : GUTTER;
}
