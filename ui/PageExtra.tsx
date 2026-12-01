import { Tooltip } from "@matter/ui";
import type { Anchor } from "../src/model.js";
import { boxesOf, pageOf } from "../src/model.js";
import { FloatingComposer } from "./Composer.js";
import { CommentIcon } from "./icons.js";
import { around } from "./marks.js";
import type { Selected } from "./selection.js";

/** A comment being written: the version it's on, and what it is about. */
export interface Pending {
  version: number;
  anchor: Anchor;
}

interface PageExtraProps {
  page: number;
  pending: Pending | undefined;
  selection: Selected | undefined;
  busy: boolean;
  /** Resolves whether the comment was made. */
  onSubmit(body: string): Promise<boolean>;
  onCancel(): void;
  /** Starts a comment on the selection. */
  onComment(): void;
}

/** What goes over a page beside its threads: the composer of a comment
 * being written on it, or the button that comments on its selected text. */
export function PageExtra({
  page,
  pending,
  selection,
  busy,
  onSubmit,
  onCancel,
  onComment,
}: PageExtraProps) {
  if (pending) {
    if (pageOf(pending.anchor) !== page) return null;
    const bound = around(boxesOf(pending.anchor)) ?? { x: 0, y: 0, w: 0, h: 0 };
    return (
      <FloatingComposer
        key={`${pending.version}:${page}:${bound.x}:${bound.y}`}
        mark={bound}
        label="Comment"
        placeholder="What should change?"
        action="Comment"
        quote={pending.anchor.kind === "text" ? pending.anchor.quote : undefined}
        busy={busy}
        onSubmit={onSubmit}
        onCancel={onCancel}
      />
    );
  }
  // In the page's right margin, level with the selection's last line, as a
  // margin note sits: no line of the text is covered.
  const last = selection?.page === page ? selection.boxes.at(-1) : undefined;
  if (!last) return null;
  return (
    <Tooltip label="Comment (C)" side="left">
      <button
        type="button"
        className="pdf-fab"
        aria-label="Comment"
        style={{ top: `${(last.y + last.h / 2) * 100}%` }}
        // Pressing it mustn't end the selection it comments on.
        onMouseDown={(event) => event.preventDefault()}
        onClick={onComment}
      >
        <CommentIcon />
      </button>
    </Tooltip>
  );
}
