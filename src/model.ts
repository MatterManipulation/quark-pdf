import * as Schema from "effect/Schema";
import type * as Types from "effect/Types";
/** A box on a page, in fractions of the page's width and height from its
 * top-left corner, so it lands on the same spot at any zoom. */
export const boxSchema = Schema.Struct({
  x: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)).check(Schema.isLessThanOrEqualTo(1)),
  y: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)).check(Schema.isLessThanOrEqualTo(1)),
  w: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)).check(Schema.isLessThanOrEqualTo(1)),
  h: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)).check(Schema.isLessThanOrEqualTo(1)),
});
export type Box = Types.Mutable<typeof boxSchema.Type>;
/** A page's or a version's number: they count from 1. */
export const pageNumber = Schema.Finite.check(Schema.isInt()).check(
  Schema.isGreaterThanOrEqualTo(1),
);
/** What a comment is about: text on a page (what it says, and where), an area
 * of a page, a page as a whole, or the whole version. */
export const anchorSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("text"),
    page: pageNumber,
    quote: Schema.String.check(Schema.isMinCodePoints(1)).check(Schema.isMaxCodePoints(4000)),
    boxes: Schema.Array(boxSchema).check(Schema.isMinLength(1)).check(Schema.isMaxLength(400)),
  }),
  Schema.Struct({ kind: Schema.Literal("area"), page: pageNumber, box: boxSchema }),
  Schema.Struct({ kind: Schema.Literal("page"), page: pageNumber }),
  Schema.Struct({ kind: Schema.Literal("version") }),
]);
export type Anchor = typeof anchorSchema.Type;
export const authorSchema = Schema.Literals(["person", "agent"]);
export type Author = typeof authorSchema.Type;
/** Text as the window or an agent sends it, which is what a tool's schema
 * publishes, so its limit and its `description` are there for an agent to
 * read: at most `max` code points, and not empty unless `empty`; then
 * trimmed as it is read, and not blank once trimmed unless `empty`. */
export const given = (
  max: number,
  { empty = false, description }: { readonly empty?: boolean; readonly description?: string } = {},
) => {
  const sent = empty
    ? Schema.String.check(Schema.isMaxCodePoints(max))
    : Schema.String.check(Schema.isMinLength(1), Schema.isMaxCodePoints(max));
  return (description ? sent.annotate({ description }) : sent).pipe(
    Schema.decodeTo(Schema.Trim),
    Schema.decodeTo(empty ? Schema.String : Schema.String.check(Schema.isMinCodePoints(1))),
  );
};
export const bodySchema = given(8000);
/** How long a call that reads a whole PDF may take: a long one takes more
 * than the 30 s a call has otherwise. */
export const READ_PDF_MS = 300000;
export const replySchema = Schema.Struct({
  id: Schema.String,
  author: authorSchema,
  name: Schema.optionalKey(Schema.String),
  body: Schema.String,
  at: Schema.String,
});
export type Reply = typeof replySchema.Type;
export const commentSchema = Schema.Struct({
  id: Schema.String,
  document: Schema.String,
  /** The version it was made on, which its anchor points into. */
  version: pageNumber,
  anchor: anchorSchema,
  body: Schema.String,
  author: authorSchema,
  name: Schema.optionalKey(Schema.String),
  at: Schema.String,
  status: Schema.Literals(["open", "resolved"]),
  resolvedAt: Schema.optionalKey(Schema.String),
  /** The latest version when it was resolved: the one that dealt with it. */
  resolvedIn: Schema.optionalKey(Schema.Finite.check(Schema.isInt())),
  replies: Schema.Array(replySchema),
  /** Whether `snapshotFile` holds the marked part of the page as the person saw it. */
  snapshot: Schema.optionalKey(Schema.Boolean),
  /** Its picture was left out of an answer that had no room for it: the next
   * feedback sends it first. */
  pictureWaiting: Schema.optionalKey(Schema.Literal(true)),
  /** On an area: the page's text inside it, when it has any. */
  areaText: Schema.optionalKey(Schema.String),
});
export type Comment = typeof commentSchema.Type;
export const versionSchema = Schema.Struct({
  n: pageNumber,
  /** Its PDF, relative to the data folder. */
  file: Schema.String,
  at: Schema.String,
  /** "file" when the followed file changed and nobody said who changed it. */
  author: Schema.Literals(["person", "agent", "file"]),
  name: Schema.optionalKey(Schema.String),
  /** What changed, as its author put it. */
  note: Schema.optionalKey(Schema.String),
  pages: Schema.Finite.check(Schema.isInt()).check(Schema.isGreaterThanOrEqualTo(0)),
  bytes: Schema.Finite.check(Schema.isInt()).check(Schema.isGreaterThanOrEqualTo(0)),
  sha256: Schema.String,
  /** Pages whose text differs from the version before; absent on the first. */
  changed: Schema.optionalKey(Schema.Array(Schema.Finite.check(Schema.isInt()))),
});
export type Version = typeof versionSchema.Type;
const agentKnown = {
  /** What Matter tells it by: for the life of its conversation, or its client's session. */
  id: Schema.String,
  /** Matter said it is gone for good: its conversation was deleted, or its client left. */
  gone: Schema.optionalKey(Schema.Literal(true)),
};
/** An agent as Matter stamped a call of its (`Call.agent`), without how it
 * may work, which no hand-off needs: Matter's own, one of a quark's (with
 * whose), or one outside Matter, which nothing can tell. */
export const agentSchema = Schema.Union([
  Schema.Struct({ ...agentKnown, kind: Schema.Literal("matter"), name: Schema.String }),
  Schema.Struct({
    ...agentKnown,
    kind: Schema.Literal("quark"),
    name: Schema.String,
    quark: Schema.Struct({ id: Schema.String, title: Schema.String }),
  }),
  Schema.Struct({
    ...agentKnown,
    kind: Schema.Literal("outside"),
    name: Schema.optionalKey(Schema.String),
  }),
]);
export type Agent = typeof agentSchema.Type;
/** An agent's name, then what kind it is: what signs its comments, and whom
 * a hand-off names. `rest` is what follows a name a window may cut: whose
 * quark's it is, or that it is outside Matter, which no name an outside
 * client gives itself can hide, so none reads as Matter's own or a quark's. */
export const agentNamed = (agent: Readonly<Agent>): { name: string; rest: string } =>
  agent.kind === "quark"
    ? { name: agent.name, rest: ` in ${agent.quark.title}` }
    : agent.kind === "outside"
      ? { name: agent.name ?? "An agent", rest: " outside Matter" }
      : { name: agent.name, rest: "" };
export const agentName = (agent: Readonly<Agent>) => {
  const { name, rest } = agentNamed(agent);
  return name + rest;
};
/** Matter's own agent, as Matter names it: a hand-off with no agent goes to it. */
export const MATTER_AGENT_NAME = "Matter";

export const handoffSchema = Schema.Struct({
  at: Schema.String,
  /** Whom it was handed to: the document's agent then; none, Matter's own. */
  to: Schema.optionalKey(agentSchema),
  /** When an agent took the feedback. */
  pickedUp: Schema.optionalKey(Schema.String),
  /** Who took it, as Matter stamped the call: who holds it now. */
  picker: Schema.optionalKey(agentSchema),
  /** Who took it, by name alone, when the caller has no agent stamp. */
  pickedUpBy: Schema.optionalKey(Schema.String),
});
export type Handoff = typeof handoffSchema.Type;
/** Whom a hand-off goes to, by name: Matter's own agent without one. */
export const whom = (agent: Readonly<Agent> | undefined) =>
  agent ? agentName(agent) : MATTER_AGENT_NAME;

/** Where a hand-off stands, by who holds it: the agent that picked it up
 * once one has, the one it was handed to before: waiting, picked up, or
 * held by one that is gone. */
export const handoffState = ({ to, pickedUp, picker }: Readonly<Handoff>) =>
  (pickedUp ? picker?.gone : to?.gone) ? "gone" : pickedUp ? "picked" : "waiting";

/** Whether an agent has a document, as the library, the document and a held one say it. */
export const handoffLine = ({ to, pickedUp, picker, pickedUpBy }: Readonly<Handoff>) => {
  if (pickedUp) {
    // A hand-off picked up before PDF kept who by Matter's stamp has its name alone.
    const name = picker ? agentName(picker) : (pickedUpBy ?? whom(to));
    return picker?.gone ? `${name} is gone` : `${name} is revising it`;
  }
  if (to?.gone) return `${agentName(to)} is gone`;
  return to?.kind === "outside"
    ? `Handed to ${agentName(to)}: it reads your comments if it asks again`
    : `Handed to ${whom(to)}`;
};

export const documentSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  /** The file on disk it was opened from. */
  source: Schema.optionalKey(Schema.String),
  /** Whether each change to `source` becomes a version. */
  following: Schema.Boolean,
  /** Why the followed file can't be read now, until it can. */
  followProblem: Schema.optionalKey(Schema.String),
  at: Schema.String,
  versions: Schema.Array(versionSchema),
  /** The agent that made its latest version an agent made, by an open or a
   * publish: whom Hand to agent tells. None for a document the person added
   * that no agent has published to since: Matter's own agent is told then. */
  agent: Schema.optionalKey(agentSchema),
  /** The person's hand-off to agents, until the next version. */
  handoff: Schema.optionalKey(handoffSchema),
  /** When an agent last took feedback: comments made after it are new to agents. */
  lastPickup: Schema.optionalKey(Schema.String),
  /** When an agent took feedback before `lastPickup`: a read going on from
   * the first page flags as new what was made after it. */
  priorPickup: Schema.optionalKey(Schema.String),
  /** The newest version the person has looked at. */
  seen: Schema.Finite.check(Schema.isInt()).check(Schema.isGreaterThanOrEqualTo(0)),
});
export type PdfDocument = typeof documentSchema.Type;
/** What a document without a title is called. */
export const UNTITLED = "Untitled PDF";
/** Documents by their latest version, newest first: how the palette and a
 * gluon's picker list them. */
export const newestFirst = (documents: readonly Readonly<PdfDocument>[]) =>
  [...documents].sort((a, b) =>
    (b.versions.at(-1)?.at ?? b.at).localeCompare(a.versions.at(-1)?.at ?? a.at),
  );
export const librarySchema = Schema.Struct({
  /** The data folder, where each version's file is. */
  root: Schema.String,
  documents: Schema.Array(documentSchema),
  comments: Schema.Array(commentSchema),
  /** Today's library stamp: an unstamped library is refused. */
  followsChecked: Schema.Literal(true),
});
export type Library = typeof librarySchema.Type;
/** The page an anchor is on, if it is on one. */
export const pageOf = (anchor: Readonly<Anchor>): number | undefined =>
  anchor.kind === "version" ? undefined : anchor.page;
/** The boxes an anchor covers on its page. */
export const boxesOf = (anchor: Readonly<Anchor>): readonly Box[] =>
  anchor.kind === "text" ? anchor.boxes : anchor.kind === "area" ? [anchor.box] : [];
/** Where to read a version's file, and its page texts beside it. */
/** How a PNG's bytes begin, and a JPEG's. */
const PNG = [0x89, 0x50, 0x4e, 0x47];
const JPEG = [0xff, 0xd8, 0xff];
/** What a snapshot or a drawn page is, by how its bytes begin; none when neither. */
export const kindOf = (data: Uint8Array): "image/png" | "image/jpeg" | undefined =>
  PNG.every((byte, index) => data[index] === byte)
    ? "image/png"
    : JPEG.every((byte, index) => data[index] === byte)
      ? "image/jpeg"
      : undefined;
export const versionFile = (document: string, n: number) => `documents/${document}/v${n}.pdf`;
export const textFile = (document: string, n: number) => `documents/${document}/v${n}.text.json`;
/** A comment's picture: a JPEG, or a PNG, as every one once was, under this one name. */
export const snapshotFile = (comment: string) => `snapshots/${comment}.png`;
/** Comments in reading order: by version, newest first, then by page and
 * where on the page, notes on the whole version first. */
export function readingOrder(a: Readonly<Comment>, b: Readonly<Comment>): number {
  if (a.version !== b.version) return b.version - a.version;
  const pa = pageOf(a.anchor) ?? 0;
  const pb = pageOf(b.anchor) ?? 0;
  if (pa !== pb) return pa - pb;
  const ya = boxesOf(a.anchor)[0]?.y ?? 0;
  const yb = boxesOf(b.anchor)[0]?.y ?? 0;
  return ya - yb || a.at.localeCompare(b.at);
}
