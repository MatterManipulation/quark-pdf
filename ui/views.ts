import { defineViews } from "@matter/sdk/window";
import * as Schema from "effect/Schema";
import { pageNumber } from "../src/model.js";
/** The window's places: every document, or one of them under review at a
 * version (its latest, following each new one, when none is given), side by
 * side with the version before when comparing, at a page when one is given.
 * A document's header goes back to every document. And each document as a
 * gluon, drawn wherever another quark holds it. */
export const views = defineViews({
  /** `choose` asks for a PDF to open as the window arrives: the palette's Open a PDF. */
  library: {
    title: "PDFs",
    params: Schema.Struct({ choose: Schema.optionalKey(Schema.Literal(true)) }),
  },
  review: {
    title: "Document",
    parent: "library",
    params: Schema.Struct({
      id: Schema.String.check(Schema.isMinCodePoints(1)),
      version: Schema.optionalKey(pageNumber),
      compare: Schema.optionalKey(Schema.Boolean),
      page: Schema.optionalKey(pageNumber),
    }),
  },
  document: { title: "Document", gluon: { place: "review" } },
});
