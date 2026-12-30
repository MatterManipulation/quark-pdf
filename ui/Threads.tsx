import { problemOf } from "@matter/sdk";
import { useCall, useHere } from "@matter/sdk/window";
import {
  Button,
  CopyButton,
  ProblemNotice,
  Switch,
  Tooltip,
  useInHand,
  useSidebar,
} from "@matter/ui";
import { type ComponentProps, useEffect, useRef, useState } from "react";
import {
  type Agent,
  agentNamed,
  type Comment,
  handoffLine,
  handoffState,
  MATTER_AGENT_NAME,
  type PdfDocument,
  pageOf,
  type Version,
} from "../src/model.js";
import { pdfService } from "../src/service.js";
import { Composer } from "./Composer.js";
import { useDraft } from "./hand/drafts.js";
import { CheckIcon, LinkIcon, LiveDot, ReopenIcon, TrashIcon } from "./icons.js";
import { When } from "./When.js";

const who = (author: Comment["author"] | Version["author"], name?: string) =>
  author === "person" ? "You" : author === "file" ? "From the file" : (name ?? "Agent");

/** An agent's name, its own part cut where it runs out of room and what kind
 * it is kept: "Fix the bugs… in Code", "claude-code outside Matter". */
export function AgentName({ agent }: { agent: Readonly<Agent> | undefined }) {
  const { name, rest } = agent ? agentNamed(agent) : { name: MATTER_AGENT_NAME, rest: "" };
  return (
    <span className="pdf-agent" data-kind={agent?.kind ?? "matter"}>
      <span className="pdf-agent-name">{name}</span>
      {agent?.kind === "outside" ? (
        // `agentNamed`'s rest, its last word one a narrow toolbar can let go.
        <span className="pdf-agent-rest">
          {" outside"}
          <span className="pdf-agent-tail">{" Matter"}</span>
        </span>
      ) : (
        rest && <span className="pdf-agent-rest">{rest}</span>
      )}
    </span>
  );
}

type Unkept = ComponentProps<typeof ProblemNotice>["problem"];

export interface ThreadActions {
  /** Shows the thread as the one in hand, or none. */
  select(comment: string | undefined): void;
  reply(comment: string, body: string): Promise<boolean>;
  note(body: string): Promise<boolean>;
  takeBack(): void;
  goToVersion(n: number | undefined): void;
  goToPage(page: number): void;
  /** Shows the file on its computer's own screen: only where the person is at it. */
  showFile(path: string): Promise<void>;
  setFollowing(following: boolean): void;
}

/**
 * The sidebar: the version being read and what changed in it, whether an
 * agent has it, the threads (this version's and those still open from
 * earlier ones, then the resolved), and a note on the whole version.
 */
export function Threads({
  doc,
  viewing,
  latest,
  threads,
  numbers,
  selected,
  busy,
  unreplied,
  switching,
  actions,
}: {
  doc: Readonly<PdfDocument>;
  viewing: Readonly<Version>;
  latest: Readonly<Version>;
  threads: readonly Readonly<Comment>[];
  numbers: ReadonlyMap<string, number>;
  selected: string | undefined;
  busy: boolean;
  /** Why a reply wasn't kept, where it is said by the reply. */
  unreplied?: Unkept;
  /** Following's change is waiting its turn in the library, behind a long look perhaps. */
  switching: boolean;
  actions: ThreadActions;
}) {
  // A place picked here says so, which puts a drawer over the page away.
  const { picked } = useSidebar();
  const hand = useInHand();
  // The file shows in its folder on its computer's own screen alone.
  const here = useHere();
  // Why the file couldn't be shown in its folder, until it is.
  const [unshown, setUnshown] = useState<ReturnType<typeof problemOf>>();
  const showFile = (path: string) =>
    void actions.showFile(path).then(
      () => setUnshown(undefined),
      (error: unknown) => setUnshown(problemOf(error)),
    );
  // What was said up to the version being read: what came later is about pages it doesn't have.
  const open = threads.filter(
    (comment) => comment.status === "open" && comment.version <= viewing.n,
  );
  const resolved = threads.filter(
    (comment) => comment.status === "resolved" && comment.version <= viewing.n,
  );
  // Open at first where the version shown resolved a thread: its answers are in view.
  const [folded, setFolded] = useState<{ readonly n: number; readonly open: boolean }>();
  const showResolved =
    folded?.n === viewing.n
      ? folded.open
      : resolved.some((comment) => comment.resolvedIn === viewing.n);
  const setShowResolved = (open: boolean) => setFolded({ n: viewing.n, open });
  const selectedResolved = resolved.some((comment) => comment.id === selected);
  return (
    <div className="pdf-side">
      <header className="pdf-version-card">
        <div className="pdf-version-line">
          <span className="pdf-version-by" data-author={viewing.author}>
            {who(viewing.author, viewing.name)}
          </span>
          <span className="pdf-faint" title={new Date(viewing.at).toLocaleString()}>
            <When at={viewing.at} />
          </span>
        </div>
        {viewing.note && <p className="pdf-version-note">{viewing.note}</p>}
        {viewing.changed && (
          <div className="pdf-changed">
            {viewing.changed.length === 0 ? (
              <span className="pdf-faint">Same text as v{viewing.n - 1}</span>
            ) : (
              <>
                <span className="pdf-faint">Changed</span>
                {viewing.changed.slice(0, 24).map((page) => (
                  <button
                    key={page}
                    type="button"
                    className="pdf-page-chip"
                    title={`Text on page ${page} changed since v${viewing.n - 1}`}
                    onClick={() => {
                      picked();
                      actions.goToPage(page);
                    }}
                  >
                    {page}
                  </button>
                ))}
              </>
            )}
          </div>
        )}
        {viewing.n !== latest.n && (
          <button
            type="button"
            className="pdf-older"
            onClick={() => {
              picked();
              actions.goToVersion(undefined);
            }}
          >
            An earlier version. <span>Go to v{latest.n}</span>
          </button>
        )}
      </header>

      {doc.handoff && (
        <div className="pdf-handoff" data-state={handoffState(doc.handoff)}>
          <LiveDot state={handoffState(doc.handoff)} />
          <span className="pdf-handoff-text">
            {handoffLine(doc.handoff)}
            <span className="pdf-faint">
              {" "}
              · <When at={doc.handoff.pickedUp ?? doc.handoff.at} />
            </span>
          </span>
          <Button size="xs" variant="ghost" onClick={actions.takeBack}>
            Stop waiting
          </Button>
        </div>
      )}

      <div className="pdf-thread-scroll">
        {open.length === 0 && resolved.length === 0 ? (
          <div className="pdf-empty-threads">
            <p>Select text or draw a box to add a comment.</p>
          </div>
        ) : (
          <ol className="pdf-threads">
            {open.map((comment) => (
              <Thread
                key={comment.id}
                comment={comment}
                number={numbers.get(comment.id)}
                viewing={viewing.n}
                selected={comment.id === selected}
                busy={busy}
                unreplied={unreplied}
                actions={actions}
              />
            ))}
          </ol>
        )}
        {resolved.length > 0 && (
          <div className="pdf-resolved">
            <button
              type="button"
              className="pdf-resolved-toggle"
              aria-expanded={showResolved || selectedResolved}
              onClick={() => setShowResolved(!showResolved)}
            >
              <CheckIcon /> Resolved
            </button>
            {(showResolved || selectedResolved) && (
              <ol className="pdf-threads">
                {resolved.map((comment) => (
                  <Thread
                    key={comment.id}
                    comment={comment}
                    number={undefined}
                    viewing={viewing.n}
                    selected={comment.id === selected}
                    busy={busy}
                    unreplied={unreplied}
                    actions={actions}
                  />
                ))}
              </ol>
            )}
          </div>
        )}
      </div>

      <footer className="pdf-side-foot">
        {/* In the hand it is the page's bar (`NoteDock`). */}
        {!hand && (
          <Composer
            key={viewing.n}
            label={`A comment on all of v${viewing.n}`}
            placeholder={`A comment on all of v${viewing.n}…`}
            action={`Comment on v${viewing.n}`}
            rows={2}
            autoFocus={false}
            busy={busy}
            onSubmit={actions.note}
          />
        )}
        {doc.source && (
          <div className="pdf-follow">
            {here ? (
              <button
                type="button"
                className="pdf-follow-file"
                title={`${doc.source}\nShow it in its folder`}
                onClick={() => doc.source && showFile(doc.source)}
              >
                <LinkIcon />
                <span>{doc.source.split(/[\\/]/).at(-1)}</span>
              </button>
            ) : (
              // Away, its folder is that computer's screen's: its whole path,
              // its end in sight, to copy or to select.
              <span className="pdf-follow-file" title={doc.source}>
                <LinkIcon />
                <span className="pdf-follow-path">
                  <bdi>{doc.source}</bdi>
                </span>
                <CopyButton text={doc.source} label="Copy its path" />
              </span>
            )}
            {doc.followProblem && doc.following && (
              <span className="pdf-follow-problem">{doc.followProblem}</span>
            )}
            {/* The file's name takes the row; following it is its switch, at the end. */}
            <Tooltip label="Update when the file changes">
              <span className="pdf-follow-switch">
                {hand && <span aria-hidden="true">Update when the file changes</span>}
                <Switch
                  label="Update when the file changes"
                  checked={doc.following}
                  busy={switching}
                  onChange={actions.setFollowing}
                />
              </span>
            </Tooltip>
          </div>
        )}
        {unshown && <ProblemNotice className="pdf-problem" problem={unshown} />}
      </footer>
    </div>
  );
}

/** One thread, which resolves, reopens and deletes itself by its own calls:
 * pressing another thread's while this one's runs is that thread's own. */
function Thread({
  comment,
  number,
  viewing,
  selected,
  busy,
  unreplied,
  actions,
}: {
  comment: Readonly<Comment>;
  number: number | undefined;
  viewing: number;
  selected: boolean;
  busy: boolean;
  unreplied: Unkept;
  actions: ThreadActions;
}) {
  const { picked } = useSidebar();
  const hand = useInHand();
  const reply = useDraft(`reply/${comment.id}`);
  /** The last reply was to this one. */
  const [tried, setTried] = useState(false);
  const [replying, setReplying] = useState(hand && reply[0] !== "");
  const statusing = useCall(pdfService.setStatus);
  const deleting = useCall(pdfService.deleteComment);
  const changing = statusing.busy || deleting.busy;
  const element = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (selected) element.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [selected]);
  const page = pageOf(comment.anchor);
  const resolved = comment.status === "resolved";
  // A reply answers someone: the person's own comment waits for one first.
  const answers = comment.author !== "person" || comment.replies.length > 0;
  /** Its place on the page: a pick. */
  const go = () => {
    picked();
    actions.select(comment.id);
  };
  const setStatus = () =>
    void statusing.run({ comment: comment.id, status: resolved ? "open" : "resolved" });
  const remove = () => {
    if (selected) actions.select(undefined);
    void deleting.run({ comment: comment.id });
  };
  return (
    <li
      ref={element}
      className="pdf-thread"
      data-author={comment.author}
      data-selected={selected || undefined}
      data-resolved={resolved || undefined}
      aria-busy={changing || undefined}
    >
      <div className="pdf-thread-head">
        <button
          type="button"
          className="pdf-thread-where"
          // Its body picks it to answer, in the sidebar.
          onClick={go}
        >
          <span
            className="pdf-pin"
            data-author={comment.author}
            data-resolved={resolved || undefined}
          >
            {number ?? (resolved ? "✓" : "·")}
          </span>
          {page !== undefined ? `Page ${page}` : `All of v${comment.version}`}
          {page !== undefined && comment.version !== viewing && (
            <span className="pdf-version-tag">v{comment.version}</span>
          )}
        </button>
        {!hand && (
          <span className="pdf-thread-tools">
            {comment.author === "person" && (
              <Tooltip label="Delete">
                <Button
                  type="button"
                  aria-label="Delete this comment"
                  disabled={changing}
                  onClick={remove}
                  size="sm"
                  icon={<TrashIcon />}
                />
              </Tooltip>
            )}
            <Tooltip label={resolved ? "Reopen" : "Resolve"}>
              <Button
                type="button"
                className={resolved ? undefined : "pdf-thread-resolve"}
                aria-label={resolved ? "Reopen this comment" : "Resolve this comment"}
                disabled={changing}
                onClick={setStatus}
                size="sm"
                icon={resolved ? <ReopenIcon /> : <CheckIcon />}
              />
            </Tooltip>
          </span>
        )}
      </div>
      <ProblemNotice problem={statusing.problem ?? deleting.problem} />
      {/* biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: the thread's own button above selects it from the keyboard */}
      <div className="pdf-thread-body" onClick={hand ? go : () => actions.select(comment.id)}>
        {comment.anchor.kind === "text" && (
          <blockquote className="pdf-quote">{comment.anchor.quote}</blockquote>
        )}
        <p className="pdf-said">{comment.body}</p>
        <div className="pdf-meta">
          <span data-author={comment.author}>{who(comment.author, comment.name)}</span>
          <span className="pdf-faint">
            {" "}
            · <When at={comment.at} />
          </span>
          {resolved && comment.resolvedIn !== undefined && (
            <span className="pdf-faint"> · resolved in v{comment.resolvedIn}</span>
          )}
        </div>
      </div>
      {comment.replies.length > 0 && (
        <ol className="pdf-replies">
          {comment.replies.map((reply) => (
            <li key={reply.id} data-author={reply.author}>
              <p className="pdf-said">{reply.body}</p>
              <div className="pdf-meta">
                <span data-author={reply.author}>{who(reply.author, reply.name)}</span>
                <span className="pdf-faint">
                  {" "}
                  · <When at={reply.at} />
                </span>
              </div>
            </li>
          ))}
        </ol>
      )}
      {hand && !replying && (
        <div className="pdf-thread-acts">
          {answers && (
            <Button variant="ghost" onClick={() => setReplying(true)}>
              Reply
            </Button>
          )}
          <Button variant="ghost" disabled={changing} onClick={setStatus}>
            {resolved ? "Reopen" : "Resolve"}
          </Button>
          {comment.author === "person" && (
            <Button variant="ghost" disabled={changing} onClick={remove}>
              Delete
            </Button>
          )}
        </div>
      )}
      {(hand ? replying : selected) && answers && (
        <Composer
          label="Reply"
          placeholder="Reply…"
          action="Reply"
          rows={2}
          autoFocus={hand}
          busy={busy}
          problem={tried ? unreplied : undefined}
          kept={hand ? reply : undefined}
          onSubmit={async (body) => {
            setTried(true);
            const kept = await actions.reply(comment.id, body);
            if (kept) {
              setTried(false);
              setReplying(false);
            }
            return kept;
          }}
          onCancel={() => {
            setTried(false);
            if (hand) setReplying(false);
            else actions.select(undefined);
          }}
        />
      )}
    </li>
  );
}
