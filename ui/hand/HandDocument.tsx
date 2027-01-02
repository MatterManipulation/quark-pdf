import {
  Button,
  type MenuGroups,
  ModalBackdrop,
  ModalPanel,
  Tooltip,
  useFullPage,
  WindowActions,
  WindowDock,
  type WindowLead,
} from "@matter/ui";
import { type ComponentProps, type ReactNode, useContext } from "react";
import { createPortal } from "react-dom";
import { agentName, handoffLine, handoffState, type PdfDocument, whom } from "../../src/model.js";
import { Composer } from "../Composer.js";
import { BoxIcon, SelectTextIcon } from "../icons.js";
import type { Pending } from "../PageExtra.js";
import type { Selected } from "../selection.js";
import { HANDOFF_WORD, type HandChoice, type Tool } from "../Toolbar.js";
import { commentKey, useDraft } from "./drafts.js";
import { EndPageContext } from "./HandLayout.js";

/** A document in the hand: its pages (`children`) from edge to edge under the
 * head and the bar. The bar has the page read, the two ways to mark, and Hand
 * over; while words are selected, them and Comment; and while a comment is
 * begun, that one alone, to go on with. A comment is written in a
 * sheet, and the threads are the page beside. */
export function HandDocument({
  doc,
  viewing,
  page,
  pages,
  tool,
  onTool,
  selection,
  pending,
  begun,
  unkept,
  busy,
  asked,
  handing,
  comparing,
  zoomed,
  bare,
  threads,
  acts,
  children,
}: {
  doc: Readonly<PdfDocument>;
  /** The version shown. */
  viewing: number;
  /** The page read, of `pages`. */
  page: number | undefined;
  pages: number;
  tool: Tool;
  onTool(tool: Tool): void;
  selection: Selected | undefined;
  /** What the comment in the sheet is about, while it is written. */
  pending: Pending | undefined;
  /** The words of one put away by Back, for the bar to go on with. */
  begun: string | undefined;
  /** Why the comment wasn't kept. */
  unkept: ComponentProps<typeof Composer>["problem"];
  /** A comment is on its way. */
  busy: boolean;
  /** A thread is open: there is something to hand over. */
  asked: boolean;
  handing: boolean;
  comparing: boolean;
  /** Larger than the width fitted. */
  zoomed: boolean;
  /** The pages have the whole screen. */
  bare: boolean;
  threads: ReactNode;
  acts: {
    /** Gives the head and the bar back. */
    show(): void;
    comment(): void;
    submit(body: string): Promise<boolean>;
    cancel(): void;
    /** Puts the sheet away, and what is written in it by. */
    leave(): void;
    /** Goes on with the comment begun. */
    resume(): void;
    hand(choice: HandChoice): void;
    takeBack(): void;
    goToVersion(n: number, compare?: boolean): void;
    zoom(step: 1 | -1 | "fit"): void;
    remove(): void;
  };
  children: ReactNode;
}) {
  useFullPage(bare, acts.show);
  const end = useContext(EndPageContext);
  const seen = doc.agent?.id ?? null;
  const to = doc.agent && !doc.agent.gone ? doc.agent : undefined;
  const handOver: WindowLead = doc.handoff
    ? {
        label: "Hand over",
        icon: "arrowUp",
        disabled: handoffLine(doc.handoff),
        onSelect: acts.takeBack,
      }
    : {
        label: `Hand to ${whom(to)}`,
        icon: "arrowUp",
        busy: handing,
        waiting: asked,
        ...(asked ? {} : { disabled: "Comment first" }),
        ...(doc.agent?.gone ? { detail: `${agentName(doc.agent)} is gone` } : {}),
        onSelect: () => acts.hand({ seen, to: to ? "agent" : "matter" }),
      };
  const more: MenuGroups = [
    [
      ...(viewing > 1
        ? [
            {
              label: `Compare with v${viewing - 1}`,
              icon: "splitVertical" as const,
              pressed: comparing,
              onSelect: () => acts.goToVersion(viewing, !comparing),
            },
          ]
        : []),
      ...(doc.versions.length > 1
        ? [
            {
              kind: "submenu" as const,
              label: "Versions",
              icon: "history" as const,
              groups: [
                doc.versions.toReversed().map((version) => ({
                  kind: "choice" as const,
                  label: `v${version.n}`,
                  detail: version.note,
                  checked: version.n === viewing,
                  onSelect: () => acts.goToVersion(version.n),
                })),
              ],
            },
          ]
        : []),
    ],
    doc.handoff
      ? [
          {
            label: "Stop waiting",
            icon: "stop",
            detail: handoffLine(doc.handoff),
            onSelect: acts.takeBack,
          },
        ]
      : to?.kind === "outside"
        ? [
            {
              label: `Hand to ${whom(undefined)}`,
              icon: "agent",
              ...(asked ? {} : { disabled: "Comment first" }),
              onSelect: () => acts.hand({ seen, to: "matter" }),
            },
          ]
        : [],
    [
      { label: "Zoom in", icon: "search", onSelect: () => acts.zoom(1) },
      {
        label: "Fit the width",
        icon: "focus",
        disabled: !zoomed,
        onSelect: () => acts.zoom("fit"),
      },
    ],
    [{ label: "Remove…", icon: "delete", danger: true, onSelect: acts.remove }],
  ];
  return (
    <>
      <WindowActions more={more} />
      {children}
      {/* A press on the bar leaves the words selected that it is about. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: it hears presses on their way to the bar's own buttons, and takes none */}
      <div className="pdf-hand-bar" onMouseDown={(event) => event.preventDefault()}>
        {begun ? (
          <WindowDock
            label="Your comment"
            lead={{ label: "Go on with your comment", icon: "conversation", onSelect: acts.resume }}
          >
            <span>{begun}</span>
          </WindowDock>
        ) : selection ? (
          <WindowDock
            label="Selected words"
            lead={{ label: "Comment", icon: "conversation", onSelect: acts.comment }}
          >
            <span>“{selection.quote}”</span>
          </WindowDock>
        ) : (
          <WindowDock label="Document" lead={handOver}>
            <span className="pdf-hand-count">
              {doc.handoff && `${HANDOFF_WORD[handoffState(doc.handoff)]} · `}
              {page && pages ? `${Math.min(page, pages)} of ${pages}` : ""}
            </span>
            <MarkButton tool="text" label="Select text" now={tool} onTool={onTool}>
              <SelectTextIcon />
            </MarkButton>
            <MarkButton tool="area" label="Draw a box" now={tool} onTool={onTool}>
              <BoxIcon />
            </MarkButton>
          </WindowDock>
        )}
      </div>
      {end && createPortal(threads, end)}
      {pending && (
        <ModalBackdrop onClose={acts.leave}>
          <ModalPanel width="medium" aria-label="Comment">
            <CommentSheet
              doc={doc.id}
              pending={pending}
              busy={busy}
              problem={unkept}
              onSubmit={acts.submit}
              onCancel={acts.cancel}
            />
          </ModalPanel>
        </ModalBackdrop>
      )}
    </>
  );
}

/** A document's one comment being written, whose words outlast the sheet. */
function CommentSheet({
  doc,
  pending,
  ...rest
}: { doc: string; pending: Pending } & Pick<
  ComponentProps<typeof Composer>,
  "busy" | "problem" | "onSubmit" | "onCancel"
>) {
  const kept = useDraft(commentKey(doc), pending);
  return (
    <Composer
      label="Comment"
      placeholder="What should change?"
      action="Comment"
      quote={pending.anchor.kind === "text" ? pending.anchor.quote : undefined}
      kept={kept}
      {...rest}
    />
  );
}

function MarkButton({
  tool,
  label,
  now,
  onTool,
  children,
}: {
  tool: Tool;
  label: string;
  now: Tool;
  onTool(tool: Tool): void;
  children: ReactNode;
}) {
  return (
    <Tooltip label={label}>
      <Button
        aria-label={label}
        variant="ghost"
        aria-pressed={now === tool}
        active={now === tool}
        icon={children}
        onClick={() => onTool(tool)}
      />
    </Tooltip>
  );
}
