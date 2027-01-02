/** What the probe asks for: well over any least size a browser has, which would hide the factor. */
const ASKED_PX = 100;
let measured: number | undefined;

/** How large the browser draws the page's text, in times the size asked for:
 * an Android app's web view draws all of it at the phone's font size, 0.8 to
 * 1.3, and a canvas at none. Measured once: the app opens its page anew as
 * that size changes. pdf.js measures the least size alone, and its text layer
 * comes out this many times as large as the page. */
export function textZoom(): number {
  if (measured !== undefined) return measured;
  const probe = document.createElement("div");
  probe.style.cssText = `position:absolute;visibility:hidden;font-size:${ASKED_PX}px`;
  document.body.append(probe);
  measured = Number.parseFloat(getComputedStyle(probe).fontSize) / ASKED_PX;
  probe.remove();
  return measured;
}
