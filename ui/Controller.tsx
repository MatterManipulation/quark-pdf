import type { QuarkClient, QuarkViewProps } from "@matter/sdk/window";
import { useCall, useLive } from "@matter/sdk/window";
import { useEffect, useEffectEvent } from "react";
import { type PageDrawing, pagesService } from "../src/service.js";
import { drawPages } from "./pdfjs.js";

/**
 * Mounted while the quark runs, its windows open or not, in Matter's own
 * window of its computer alone (never a browser's page, a phone or another
 * computer's Matter); draws nothing of its own. It draws the pages agents ask to see, which the quark's process
 * can't, and hands them back.
 */
export function Controller({ client }: QuarkViewProps) {
  const { drawings } = useLive(pagesService.state);
  return drawings.map((drawing) => <Drawing key={drawing.id} drawing={drawing} client={client} />);
}

/** One drawing, drawn once as it arrives and answered by its own calls, so
 * drawings that finish together are each answered. One that goes before it
 * is drawn (answered by time, or its caller gone) stops, and answers nothing. */
function Drawing({ drawing, client }: { drawing: PageDrawing; client: QuarkClient }) {
  const drawn = useCall(pagesService.drawn);
  const failed = useCall(pagesService.failed);
  const draw = useEffectEvent((signal: AbortSignal) => {
    const { file, bytes, pages, width } = drawing;
    drawPages(client.fileUrl(file), bytes, pages, width, signal).then(
      (images) => {
        if (!signal.aborted) void drawn.run({ drawing: drawing.id, images });
      },
      (error: unknown) => {
        if (!signal.aborted)
          void failed.run({
            drawing: drawing.id,
            message: error instanceof Error ? error.message : String(error),
          });
      },
    );
  });
  useEffect(() => {
    const stop = new AbortController();
    draw(stop.signal);
    return () => stop.abort();
  }, []);
  return null;
}
