import type { CallAgent } from "@matter/sdk";
import { Call } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import { type Agent, agentName } from "./model.js";

/** The agent behind a call as PDF keeps it, from Matter's stamp even
 * through a relay: what telling it needs, and its name. */
export const keptAgent = (agent: CallAgent): Agent =>
  agent.kind === "quark"
    ? { id: agent.id, kind: agent.kind, name: agent.name, quark: agent.quark }
    : agent.kind === "matter"
      ? { id: agent.id, kind: agent.kind, name: agent.name }
      : {
          id: agent.id,
          kind: agent.kind,
          ...(agent.name === undefined ? {} : { name: agent.name }),
        };

/** Who wrote, published or picked up: the agent behind the call and its
 * name. The kit names the conversation, without its engine or model. */
export const caller = Effect.gen(function* () {
  const { agent } = yield* Call;
  if (!agent) return { name: "An agent" };
  const kept = keptAgent(agent);
  return { name: agentName(kept), agent: kept };
});

export const agentLabel = () => Effect.map(caller, ({ name }) => name);
