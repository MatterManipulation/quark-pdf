import { useEffect, useEffectEvent, useState } from "react";

export type Loaded<A> =
  | { kind: "ready"; value: A }
  | { kind: "loading"; last?: A }
  | { kind: "failed"; problem: { message: string }; last?: A };

const lastOf = <A>(loaded: Loaded<A>) => (loaded.kind === "ready" ? loaded.value : loaded.last);
/** Canvas and pdf.js resources belong to the window. Late results never replace a newer URL. */
export function useAsset<A>(url: string | undefined, load: (url: string) => Promise<A>): Loaded<A> {
  const [state, setState] = useState<{ url: string | undefined; loaded: Loaded<A> }>({
    url: undefined,
    loaded: { kind: "loading" },
  });
  const read = useEffectEvent(load);
  useEffect(() => {
    let active = true;
    const keep = (loaded: Loaded<A>) => {
      if (active)
        setState((previous) => ({
          url,
          loaded: loaded.kind === "ready" ? loaded : { ...loaded, last: lastOf(previous.loaded) },
        }));
    };
    keep({ kind: "loading" });
    if (url)
      read(url).then(
        (value) => keep({ kind: "ready", value }),
        () => keep({ kind: "failed", problem: { message: "The PDF couldn't be drawn." } }),
      );
    return () => {
      active = false;
    };
  }, [url]);
  return state.url === url ? state.loaded : { kind: "loading", last: lastOf(state.loaded) };
}
