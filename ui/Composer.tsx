import { Button, ProblemNotice, TextAreaField } from "@matter/ui";
import { type ComponentProps, type CSSProperties, useLayoutEffect, useRef, useState } from "react";
import type { Box } from "../src/model.js";

/** Writing a comment or a reply, as Matter's message box is written: Enter
 * sends it, Shift+Enter starts a new line, Escape lets it go. */
export function Composer({
  label,
  placeholder,
  action,
  quote,
  busy,
  problem,
  kept,
  rows = 3,
  autoFocus = true,
  className,
  style,
  onSubmit,
  onCancel,
}: {
  label: string;
  placeholder: string;
  action: string;
  quote?: string | undefined;
  busy?: boolean;
  /** Why it wasn't kept, said where it is written. */
  problem?: ComponentProps<typeof ProblemNotice>["problem"];
  /** In the hand: the words, and how to write them, which outlast this until
   * they are sent or Cancel lets them go; Escape is Back's, and keeps them. */
  kept?: readonly [words: string, write: (words: string) => void] | undefined;
  rows?: number;
  autoFocus?: boolean;
  className?: string;
  style?: CSSProperties;
  /** Resolves to whether it was kept, so what was written stays when it wasn't. */
  onSubmit(body: string): Promise<boolean>;
  onCancel?(): void;
}) {
  const own = useState("");
  const [body, setBody] = kept ?? own;
  const send = async () => {
    if (!body.trim() || busy) return;
    if (await onSubmit(body.trim())) setBody("");
  };
  return (
    <form
      className={["pdf-composer", className].filter(Boolean).join(" ")}
      style={style}
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && onCancel && !kept) {
          event.preventDefault();
          event.stopPropagation();
          onCancel();
        } else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
          event.preventDefault();
          void send();
        }
      }}
      // A press inside isn't a press on the page beneath.
      onPointerDown={(event) => event.stopPropagation()}
    >
      {quote && <blockquote className="pdf-quote">{quote}</blockquote>}
      <TextAreaField
        aria-label={label}
        placeholder={placeholder}
        rows={rows}
        noResize
        autoFocus={autoFocus}
        value={body}
        onChange={(event) => setBody(event.target.value)}
      />
      {problem && <ProblemNotice problem={problem} />}
      {(body.trim() || onCancel) && (
        <div className="pdf-composer-actions">
          {onCancel && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setBody("");
                onCancel();
              }}
            >
              Cancel
            </Button>
          )}
          <Button size="sm" variant="primary" type="submit" disabled={!body.trim() || busy}>
            {action}
          </Button>
        </div>
      )}
    </form>
  );
}

/** Room kept between the composer and the edge of what the window shows. */
const MARGIN = 12;

/**
 * The composer over a page, beside what it's about: below the mark, or above
 * it when the window shows no room below; scrolled fully into view either
 * way, and focused without the page jumping.
 */
export function FloatingComposer({
  mark,
  ...props
}: { mark: Box } & Omit<ComponentProps<typeof Composer>, "autoFocus" | "className" | "style">) {
  const element = useRef<HTMLDivElement>(null);
  const [above, setAbove] = useState(false);
  const placed = useRef(false);
  useLayoutEffect(() => {
    const box = element.current;
    const page = box?.closest<HTMLElement>(".pdf-page");
    const desk = box?.closest<HTMLElement>(".pdf-desk");
    if (!box || !page || !desk) return;
    const view = desk.getBoundingClientRect();
    const here = box.getBoundingClientRect();
    if (!placed.current) {
      placed.current = true;
      const markTop = page.getBoundingClientRect().top + mark.y * page.offsetHeight;
      const roomBelow = here.bottom <= view.bottom - MARGIN;
      const roomAbove = markTop - 10 - here.height >= view.top + MARGIN;
      if (!roomBelow && roomAbove) return setAbove(true);
    }
    if (here.bottom > view.bottom - MARGIN)
      desk.scrollBy({ top: here.bottom - view.bottom + MARGIN, behavior: "smooth" });
    else if (here.top < view.top + MARGIN)
      desk.scrollBy({ top: here.top - view.top - MARGIN, behavior: "smooth" });
    box.querySelector("textarea")?.focus({ preventScroll: true });
  }, [above, mark.y]);
  return (
    <div
      ref={element}
      className="pdf-floating"
      data-above={above || undefined}
      style={{
        // Within the page, however narrow it is drawn.
        left: `clamp(0px, ${mark.x * 100}%, calc(100% - min(320px, 100%)))`,
        top: above ? `calc(${mark.y * 100}% - 10px)` : `calc(${(mark.y + mark.h) * 100}% + 10px)`,
      }}
    >
      <Composer {...props} autoFocus={false} />
    </div>
  );
}
