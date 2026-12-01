// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { useAsset } from "../ui/assets.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

test("a late window resource cannot replace a newer URL, and the previous picture stays while loading", async () => {
  const pending = new Map<string, (value: string) => void>();
  const load = (url: string) => new Promise<string>((resolve) => pending.set(url, resolve));
  function Picture({ url }: { url: string }) {
    const image = useAsset(url, load);
    return (
      <output>
        {image.kind}:{image.kind === "ready" ? image.value : image.last}
      </output>
    );
  }
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<Picture url="first" />));
    await act(async () => root.render(<Picture url="second" />));
    await act(async () => pending.get("first")?.("stale"));
    expect(host.textContent).toBe("loading:");
    await act(async () => pending.get("second")?.("second image"));
    expect(host.textContent).toBe("ready:second image");
    await act(async () => root.render(<Picture url="third" />));
    expect(host.textContent).toBe("loading:second image");
    await act(async () => pending.get("third")?.("third image"));
    expect(host.textContent).toBe("ready:third image");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
