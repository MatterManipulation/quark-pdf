import { type RefObject, useRef } from "react";

/** How far a finger goes before its way is decided, as Matter's Back has it. */
const LOCK = 8;

/** The left edge over pages closer than the width fitted, where a finger that goes across is
 * Matter's, for Back. Matter leaves one to what was scrolled across under it, as such pages are, so
 * this lies beside `desk`, which scrolls them, and not in it. One that goes down scrolls the pages
 * from here, and a tap is given to what it covers. It stays on the page where it isn't wanted and
 * only takes no finger (hand.css): come as a finger lifts from a button, it would be something new
 * to press, and an iPhone then takes the tap for a hover, with no click. */
export function PageEdge({ desk }: { desk: RefObject<HTMLElement | null> }) {
  const pressed = useRef<PointerEvent>(undefined);
  /** How far down the finger was, once it goes that way. */
  const down = useRef<number>(undefined);
  return (
    <span
      className="pdf-edge"
      aria-hidden="true"
      onPointerDown={({ isPrimary, nativeEvent }) => {
        if (isPrimary) pressed.current = nativeEvent;
        down.current = undefined;
      }}
      onPointerMove={({ isPrimary, buttons, clientX, clientY }) => {
        const from = pressed.current;
        if (!from || !desk.current || !isPrimary || !buttons) return;
        const along = Math.abs(clientY - from.clientY);
        if (down.current !== undefined) desk.current.scrollTop += down.current - clientY;
        else if (along < LOCK || along < Math.abs(clientX - from.clientX)) return;
        down.current = clientY;
      }}
      onClick={({ currentTarget, clientX, clientY, nativeEvent }) => {
        const covered = document
          .elementsFromPoint(clientX, clientY)
          .find((each) => each !== currentTarget);
        if (!pressed.current || !covered) return;
        covered.dispatchEvent(new PointerEvent("pointerdown", pressed.current));
        covered.dispatchEvent(new MouseEvent("click", nativeEvent));
        // As the browser does for a tap on the pages.
        window.getSelection()?.removeAllRanges();
      }}
    />
  );
}
