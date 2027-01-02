import { useState } from "react";

const ZOOMS = [0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 3];
/** Fitting the width stops here: past it, lines grow too long to read in a wide window. */
const FIT_MOST = 1.6;
const FIT_LEAST = 0.2;

/** The scale at which pages `width` points wide (side by side, when
 * comparing) fill `room` pixels. */
export const fitScale = (room: number, width: number) =>
  Math.max(FIT_LEAST, Math.min(FIT_MOST, room / width));

/** How pages are zoomed: fitting the width (at `fit`), or a step of `ZOOMS`. */
export function useZoom(fit: number) {
  const [zoom, setZoom] = useState<"fit" | number>("fit");
  const scale = zoom === "fit" ? fit : zoom;
  const zoomTo = (step: 1 | -1 | "fit") =>
    setZoom(
      step === "fit"
        ? step
        : step > 0
          ? (ZOOMS.find((value) => value > scale + 0.001) ?? scale)
          : ([...ZOOMS].reverse().find((value) => value < scale - 0.001) ?? scale),
    );
  return { zoom, scale, zoomTo, setZoom };
}
