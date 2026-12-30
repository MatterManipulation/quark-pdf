import { Button, Tooltip } from "@matter/ui";
import { useEffect, useRef } from "react";
import {
  type Agent,
  agentName,
  type Handoff,
  handoffLine,
  handoffState,
  type PdfDocument,
  whom,
} from "../src/model.js";
import { BoxIcon, HandIcon, LiveDot, MinusIcon, PlusIcon, SelectTextIcon } from "./icons.js";
import { AgentName } from "./Threads.js";

/** How a page is marked: by selecting its text, or by drawing a box. */
export type Tool = "text" | "area";

interface ToolbarProps {
  doc: Readonly<PdfDocument>;
  /** The version shown. */
  viewing: number;
  onVersion(n: number): void;
  tool: Tool;
  onTool(tool: Tool): void;
  /** Fitting the width, or a set scale; `scale` is the one drawn. */
  zoom: "fit" | number;
  scale: number;
  onZoom(step: 1 | -1 | "fit"): void;
  handing: boolean;
  /** A thread is open: there is something to hand over. */
  asked: boolean;
  /** Hands it over as the person chose. */
  onHand(choice: HandChoice): void;
}

/** A document's versions, how it is marked and zoomed, and its hand-off. */
export function Toolbar({
  doc,
  viewing,
  onVersion,
  tool,
  onTool,
  zoom,
  scale,
  onZoom,
  handing,
  asked,
  onHand,
}: ToolbarProps) {
  // The version on screen stays in sight in the strip, however narrow.
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    strip.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [viewing, doc.versions.length]);
  return (
    <div className="pdf-toolbar">
      <div ref={strip} className="pdf-versions" role="tablist" aria-label="Versions">
        {doc.versions.map((version) => (
          <button
            key={version.n}
            type="button"
            role="tab"
            aria-selected={version.n === viewing}
            className="pdf-version-chip"
            data-unseen={version.n > doc.seen || undefined}
            data-author={version.author}
            title={[
              `v${version.n}`,
              version.author === "person"
                ? "You"
                : version.author === "file"
                  ? "From the file"
                  : (version.name ?? "Agent"),
              new Date(version.at).toLocaleString(),
              version.note,
            ]
              .filter(Boolean)
              .join(" · ")}
            onClick={() => onVersion(version.n)}
          >
            v{version.n}
          </button>
        ))}
      </div>
      <div className="pdf-toolbar-space" />
      <fieldset className="pdf-mark-tool" aria-label="Mark">
        <Tooltip label="Select text">
          <Button
            className="pdf-mark-button"
            size="sm"
            variant="ghost"
            active={tool === "text"}
            aria-pressed={tool === "text"}
            onClick={() => onTool("text")}
          >
            <SelectTextIcon /> <span className="pdf-mark-label">Select text</span>
          </Button>
        </Tooltip>
        <Tooltip label="Draw a box">
          <Button
            className="pdf-mark-button"
            size="sm"
            variant="ghost"
            active={tool === "area"}
            aria-pressed={tool === "area"}
            onClick={() => onTool("area")}
          >
            <BoxIcon /> <span className="pdf-mark-label">Draw a box</span>
          </Button>
        </Tooltip>
      </fieldset>
      <fieldset className="pdf-zoom" aria-label="Zoom">
        <Tooltip label="Zoom out">
          <Button type="button" onClick={() => onZoom(-1)} size="sm" icon={<MinusIcon />} />
        </Tooltip>
        <button
          type="button"
          className="pdf-zoom-level"
          title="Fit the width"
          data-fit={zoom === "fit" || undefined}
          onClick={() => onZoom("fit")}
        >
          {zoom === "fit" ? "Fit" : `${Math.round(scale * 100)}%`}
        </button>
        <Tooltip label="Zoom in">
          <Button type="button" onClick={() => onZoom(1)} size="sm" icon={<PlusIcon />} />
        </Tooltip>
      </fieldset>
      {doc.handoff ? (
        // In the button's place, about its size, so the toolbar holds still.
        <WithAgent handoff={doc.handoff} />
      ) : (
        <HandControl doc={doc} handing={handing} asked={asked} onHand={onHand} />
      )}
    </div>
  );
}

/** What the toolbar keeps where Hand to agent was, while an agent has it. */
export const HANDOFF_WORD = { waiting: "Handed", picked: "Revising", gone: "Gone" } as const;

/** That an agent has the document, in a word and a dot, the whole line on
 * hover: in the toolbar, and in a held document's head. */
export function WithAgent({ handoff }: { handoff: Readonly<Handoff> }) {
  const line = handoffLine(handoff);
  return (
    <Tooltip label={line}>
      <span className="pdf-with-agent" role="status" aria-label={line}>
        <LiveDot state={handoffState(handoff)} />
        <span>{HANDOFF_WORD[handoffState(handoff)]}</span>
      </span>
    </Tooltip>
  );
}

/** What the person chose: the document's agent or Matter's own, while the
 * document's agent is the one shown (`seen`, null for none). */
export interface HandChoice {
  readonly seen: string | null;
  readonly to: "agent" | "matter";
}

/** Hand to agent, naming whom it tells: the document's agent, or Matter's
 * own when it has none. When its agent is gone, it says so and offers
 * Matter's own agent, for the person to choose; beside an agent outside
 * Matter, which may never ask again, Matter's own is offered too. */
function HandControl({
  doc,
  handing,
  asked,
  onHand,
}: Pick<ToolbarProps, "doc" | "handing" | "asked" | "onHand">) {
  const seen = doc.agent?.id ?? null;
  const gone = doc.agent?.gone ? doc.agent : undefined;
  const to = gone ? undefined : doc.agent;
  const disabled = handing || !asked;
  return (
    <>
      {gone && (
        <Tooltip label={`${agentName(gone)} is gone`}>
          <span className="pdf-agent-gone" role="status" aria-label={`${agentName(gone)} is gone`}>
            <LiveDot state="gone" />
            <span className="pdf-gone-label">
              <span className="pdf-agent-name">{agentName(gone)}</span>
              <span className="pdf-gone-word">{" is gone"}</span>
            </span>
            <span className="pdf-gone-short" aria-hidden="true">
              Gone
            </span>
          </span>
        </Tooltip>
      )}
      {to && (
        <HandButton
          agent={to}
          primary
          disabled={disabled}
          title={
            !asked
              ? "Comment first"
              : to.kind === "outside"
                ? "It reads your comments if it asks again: Matter can't tell it"
                : `Send your comments to ${agentName(to)} for the next version`
          }
          onClick={() => onHand({ seen, to: "agent" })}
        />
      )}
      {(!to || to.kind === "outside") && (
        <HandButton
          agent={undefined}
          beside={to !== undefined}
          primary={!to}
          disabled={disabled}
          title={
            asked
              ? "Send your comments to Matter's own agent for the next version"
              : "Comment first"
          }
          onClick={() => onHand({ seen, to: "matter" })}
        />
      )}
    </>
  );
}

/** One way to hand it over: to `agent`, or Matter's own agent without one.
 * Whom it names stays at any width, the name cut first. */
function HandButton({
  agent,
  beside = false,
  primary,
  disabled,
  title,
  onClick,
}: {
  agent: Readonly<Agent> | undefined;
  /** Offered beside another, which keeps the room when narrow. */
  beside?: boolean;
  primary: boolean;
  disabled: boolean;
  title: string;
  onClick(): void;
}) {
  return (
    <Button
      className="pdf-hand"
      data-to={agent ? "agent" : "matter"}
      data-beside={beside || undefined}
      size="sm"
      variant={primary ? "primary" : "ghost"}
      disabled={disabled}
      onClick={onClick}
      aria-label={`Hand to ${whom(agent)}`}
      title={title}
    >
      <HandIcon />{" "}
      <span className="pdf-hand-words">
        <span className="pdf-hand-verb">{"Hand to "}</span>
        <AgentName agent={agent} />
      </span>
    </Button>
  );
}
