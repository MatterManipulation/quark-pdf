import type { GluonProps } from "@matter/sdk/window";
import { useCall, useLive } from "@matter/sdk/window";
import { Button, Icon, ListState, Tooltip } from "@matter/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import type { PdfDocument, Version } from "../src/model.js";
import { pdfService } from "../src/service.js";
import { usePdf, useWidth } from "./hooks.js";
import { gutterFor } from "./layout.js";
import { Pages } from "./Pages.js";
import { WithAgent } from "./Toolbar.js";
import type { views } from "./views.js";
import { fitScale } from "./zoom.js";

const unchanged: ReadonlySet<number> = new Set();

/**
 * A document held in another quark, beside a Code thread say: its latest
 * version's pages at the holder's width, following each new one, to read.
 * Commenting, marking and Hand to are in PDF's own window, a press away: a
 * panel 360 px wide leaves no room for pages beside the threads, and half a
 * review there would be a worse one.
 */
export function DocumentGluon({ id, client, place, framed, open }: GluonProps<typeof views>) {
  const library = useLive(pdfService.state);
  const doc = library.documents.find((each) => each.id === id);
  if (!doc) return <ListState>This document was removed from PDF.</ListState>;
  const latest = doc.versions.at(-1);
  if (!latest) return <ListState tone="loading">Reading it…</ListState>;
  return (
    <div className="pdf-held" data-place={place}>
      {/* Matter's frame names it and opens PDF where it frames it; a holder's own box doesn't. */}
      {!framed && (
        <header className="pdf-held-head">
          <span className="pdf-held-version">v{latest.n}</span>
          {doc.handoff && <WithAgent handoff={doc.handoff} />}
          <Tooltip label="Open in PDF">
            <Button
              size="sm"
              aria-label="Open in PDF"
              icon={<Icon name="ownWindow" />}
              onClick={() => open("review", { id })}
            />
          </Tooltip>
        </header>
      )}
      {doc.following && doc.followProblem && (
        <p className="pdf-held-problem" role="status">
          {doc.followProblem}
        </p>
      )}
      <HeldPages doc={doc} latest={latest} url={client.fileUrl(`${library.root}/${latest.file}`)} />
    </div>
  );
}

/** The latest version's pages, fitting the width, as the document's own view
 * fits them; the person has seen it once a page of it is drawn. */
function HeldPages({
  doc,
  latest,
  url,
}: {
  doc: Readonly<PdfDocument>;
  latest: Readonly<Version>;
  url: string;
}) {
  const seeing = useCall(pdfService.seen);
  const desk = useRef<HTMLDivElement>(null);
  const width = useWidth(desk);
  const loaded = usePdf(url, latest.bytes);
  // The version before shows as a still picture until this one is read, as in the window.
  const pdf = loaded.kind === "ready" ? loaded.value : loaded.last;
  const isCurrent = loaded.kind === "ready";
  const changed = useMemo(() => new Set(latest.changed ?? []), [latest.changed]);
  const gutter = gutterFor(width ?? 0);
  const widest = Math.max(1, ...(pdf?.sizes ?? []).map((size) => size.width));
  const scale = fitScale((width ?? 0) - gutter * 2, widest);

  const shown = `${doc.id}/${latest.n}`;
  const [drawnOf, setDrawnOf] = useState<string>();
  useEffect(() => {
    if (drawnOf === shown && doc.seen < latest.n)
      void seeing.run({ document: doc.id, version: latest.n });
  }, [drawnOf, shown, latest.n, doc.seen, doc.id, seeing.run]);

  return (
    <div ref={desk} className="pdf-desk pdf-held-desk">
      {loaded.kind === "failed" ? (
        <ListState className="pdf-desk-state" tone="danger">
          {loaded.problem.message}
        </ListState>
      ) : !pdf || width === undefined ? (
        <ListState className="pdf-desk-state" tone="loading">
          Opening v{latest.n}…
        </ListState>
      ) : (
        <Pages
          current={{ n: latest.n, pdf }}
          before={undefined}
          scale={scale}
          gutter={gutter}
          root={desk}
          selectable={isCurrent}
          changed={isCurrent ? changed : unchanged}
          active={() => false}
          onCanvas={(_, canvas) => {
            if (canvas && isCurrent) setDrawnOf(shown);
          }}
          marks={() => null}
        />
      )}
    </div>
  );
}
