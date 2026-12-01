// PDF's expected failures. Each carries what its call site knows, which an
// agent reads as `detail`; its class owns the words. A person reads the
// message, so paths, codes and tool names stay in the fields and guidance.
import { CodedError } from "@matter/sdk";
import * as Schema from "effect/Schema";

/** A file's name from its path, on any platform: the window imports this
 * module too, so it can't use `node:path`. */
const nameOf = (path: string) => path.split(/[\\/]/).at(-1) ?? path;

export class NOT_A_PDF extends CodedError<NOT_A_PDF>()("NOT_A_PDF", {
  fields: { file: Schema.String },
  message: ({ file }) => `${nameOf(file)} isn't a readable PDF.`,
  guidance: "Choose a complete PDF. If it's still being saved, try again once it's done.",
}) {}

/** A PDF pdf.js can read only with its password, which Matter doesn't ask for. */
export class PDF_PROTECTED extends CodedError<PDF_PROTECTED>()("PDF_PROTECTED", {
  fields: { file: Schema.String },
  message: ({ file }) => `${nameOf(file)} is protected by a password.`,
  guidance: "Choose a copy saved without its password.",
}) {}

export class PATH_NOT_ABSOLUTE extends CodedError<PATH_NOT_ABSOLUTE>()("PATH_NOT_ABSOLUTE", {
  fields: { path: Schema.String },
  message: "That isn't a full path to a PDF.",
  agentGuidance: "Give the PDF's full path, from the root of the disk.",
}) {}

export class FILE_NOT_FOUND extends CodedError<FILE_NOT_FOUND>()("FILE_NOT_FOUND", {
  fields: { path: Schema.String },
  message: ({ path }) => `${nameOf(path)} isn't there.`,
  agentGuidance: "Check the path, or build the PDF first if it doesn't exist yet.",
}) {}

export class FILE_UNREADABLE extends CodedError<FILE_UNREADABLE>()("FILE_UNREADABLE", {
  fields: { path: Schema.String },
  message: ({ path }) => `${nameOf(path)} couldn't be read.`,
  agentGuidance: "Give the path of a PDF file this computer lets you read, not a folder.",
}) {}

export class PAGE_OUT_OF_RANGE extends CodedError<PAGE_OUT_OF_RANGE>()("PAGE_OUT_OF_RANGE", {
  fields: { version: Schema.Int, page: Schema.Int, pages: Schema.Int },
  message: ({ version, page }) => `v${version} has no page ${page}.`,
  agentGuidance: "Give a page from 1 to its page count, `pages`.",
}) {}

export class QUOTE_NOT_FOUND extends CodedError<QUOTE_NOT_FOUND>()("QUOTE_NOT_FOUND", {
  fields: {
    title: Schema.String,
    version: Schema.Int,
    page: Schema.optionalKey(Schema.Int),
    quote: Schema.String,
  },
  message: ({ title, version, page, quote }) =>
    `${page ? `Page ${page}` : `v${version}`} of ${title} doesn't say ${JSON.stringify(quote.slice(0, 120))}.`,
  agentGuidance:
    "Quote a few words exactly as the page has them (matter_pdf_read gives the text), or give just the page.",
}) {}

export class PAGES_NOT_FOUND extends CodedError<PAGES_NOT_FOUND>()("PAGES_NOT_FOUND", {
  /** `of` names what was asked: a version, or a draft's file. */
  fields: { of: Schema.String, range: Schema.String, pages: Schema.Int },
  message: ({ of, range }) => `${of} has no pages ${JSON.stringify(range)}.`,
  agentGuidance: 'Give a range within 1 to its page count, `pages`, such as "1-3, 6".',
}) {}

export class NO_DOCUMENT extends CodedError<NO_DOCUMENT>()("NO_DOCUMENT", {
  message: "Neither a document nor a path was given.",
  agentGuidance: "Give a document's id, or the path of a PDF.",
}) {}

export class NOTHING_TO_DO extends CodedError<NOTHING_TO_DO>()("NOTHING_TO_DO", {
  message: "Neither a reply nor a change to the thread was given.",
  agentGuidance: "Give a body, resolve, or both.",
}) {}

export class NO_FILE extends CodedError<NO_FILE>()("NO_FILE", {
  fields: { title: Schema.String },
  message: ({ title }) => `${title} follows no file.`,
  agentGuidance: "Give the new PDF's path.",
}) {}

export class NO_CHANGES extends CodedError<NO_CHANGES>()("NO_CHANGES", {
  fields: { file: Schema.String, version: Schema.Int },
  message: ({ file, version }) =>
    `${nameOf(file)} is the same as v${version}, which is published already.`,
  agentGuidance:
    "Rebuild the PDF with your changes first. If nothing needed changing, publish with unchanged: true to answer the threads and end the hand-off.",
}) {}

export class PAGES_UNAVAILABLE extends CodedError<PAGES_UNAVAILABLE>()("PAGES_UNAVAILABLE", {
  fields: { file: Schema.String },
  message: "The pages weren't drawn in time.",
  agentGuidance:
    "Try again; PDF's page drawer may still be starting or reloading. The PDF itself is available at `file`.",
}) {}

export class PAGES_NOT_DRAWN extends CodedError<PAGES_NOT_DRAWN>()("PAGES_NOT_DRAWN", {
  /** What the window said went wrong. */
  fields: { error: Schema.String },
  message: "The pages couldn't be drawn.",
}) {}

export class DOCUMENT_NOT_FOUND extends CodedError<DOCUMENT_NOT_FOUND>()("DOCUMENT_NOT_FOUND", {
  /** The id, title or path asked for. */
  fields: { document: Schema.String },
  message: "No one document matches that.",
  agentGuidance:
    "A title names a document only when no other has it: give its id, from matter_pdf_documents, or its file's path, or open the PDF with matter_pdf_open.",
}) {}

export class VERSION_NOT_FOUND extends CodedError<VERSION_NOT_FOUND>()("VERSION_NOT_FOUND", {
  /** The version asked for (none: the latest), and those there are. */
  fields: {
    title: Schema.String,
    version: Schema.optionalKey(Schema.Int),
    versions: Schema.Array(Schema.Int),
  },
  message: ({ title, version }) => `There is no version ${version ?? "yet"} of ${title}.`,
  agentGuidance: "Give one of its `versions`.",
}) {}

export class COMMENT_NOT_FOUND extends CodedError<COMMENT_NOT_FOUND>()("COMMENT_NOT_FOUND", {
  fields: { comment: Schema.String },
  message: "That comment isn't there any more.",
  agentGuidance: "Give a comment's id, from matter_pdf_feedback.",
}) {}

/** The agent a hand-off was meant for is gone for good, as Matter said:
 * nothing else is told in its place. */
export class AGENT_GONE extends CodedError<AGENT_GONE>()("AGENT_GONE", {
  fields: { agent: Schema.String },
  message: ({ agent }) => `${agent} is gone.`,
  guidance: "Hand it to Matter's agent instead, or ask another agent to read your comments.",
}) {}

/** Another agent made a version while the person chose whom to hand it to. */
export class AGENT_CHANGED extends CodedError<AGENT_CHANGED>()("AGENT_CHANGED", {
  message: "Another agent made a version meanwhile.",
  guidance: "Hand it over again: the button names the agent now.",
}) {}
