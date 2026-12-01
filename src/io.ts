import { CodedError } from "@matter/sdk";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export class PdfIo extends CodedError<PdfIo>()("PDF_IO", {
  fields: { cause: Schema.Defect() },
  message: "The PDF's files couldn't be read or saved.",
}) {}
export const io = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (cause) => new PdfIo({ cause }) });
