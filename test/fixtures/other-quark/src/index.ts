// Another quark, in an installation of its own, whose agents call PDF's
// tools: what PDF keeps of them and whom its hand-offs tell; and which holds
// an item its agent names, a PDF's document say, as Code holds one beside a
// thread, with no contract of PDF's.
import {
  DependencyUnavailable,
  defineService,
  GluonGone,
  GluonKindUnknown,
  gluonRefSchema,
} from "@matter/sdk";
import { Agents, defineQuark, Gluons, implement } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const Other = defineService("other", {
  open: {
    input: { key: Schema.String, name: Schema.String, folder: Schema.String },
    tool: { title: "Open an agent", description: "Opens one of this quark's agents." },
  },
  hold: {
    input: { quark: Schema.String, kind: Schema.String, id: Schema.String },
    output: gluonRefSchema,
    errors: [GluonKindUnknown, GluonGone, DependencyUnavailable],
    tool: { title: "Hold an item", description: "Holds an item of any quark, as named." },
  },
});
export default defineQuark({
  services: [Other],
  start: Effect.succeed([
    implement(Other, {
      open: Effect.fn(function* ({ key, name, folder }) {
        yield* Agents.open({ key, name, folder, engine: "claude" });
      }),
      hold: (item) => Gluons.named(item),
    }),
  ]),
});
