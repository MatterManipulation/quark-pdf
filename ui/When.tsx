import { relativeTime, useNow } from "@matter/ui";

/** When something happened, as Matter says it, moving on with Matter's clock. */
export function When({ at }: { at: string }) {
  return relativeTime(Date.parse(at), useNow());
}
