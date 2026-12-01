// A PDF dropped on the window, wherever it is dropped (the library, or an
// open document), opens as a document of its own: one handler for both, so
// they never differ. The document it was dropped on is untouched.
import type { QuarkClient } from "@matter/sdk/window";
import { useCall, useHere } from "@matter/sdk/window";
import { ProblemNotice } from "@matter/ui";
import { type DragEvent, useState } from "react";
import { pdfService } from "../src/service.js";

const hasFiles = (event: DragEvent) => [...event.dataTransfer.types].includes("Files");
const isPdf = (file: File) => file.name.toLowerCase().endsWith(".pdf");
/** What a drop away from the window's computer gets, before and after it lands. */
const FROM_DEVICE = "A file from this device can't be given to a document on another computer.";

/** Opens PDFs, each in turn, by their paths; the one alone opens where it
 * can be read (`open`), several stay where they were dropped. A drop's
 * files that aren't PDFs say so, until the next drop. `started` hears each
 * adding begin, so what failed before it is said no more. */
export function usePdfDrop(
  client: QuarkClient,
  open: (id: string) => void,
  started: () => void = () => {},
) {
  const adding = useCall(pdfService.addFile);
  // A file on the person's device is no path on the window's computer.
  const here = useHere();
  const [dragging, setDragging] = useState(false);
  const [notPdfs, setNotPdfs] = useState<readonly string[]>([]);
  const [fromDevice, setFromDevice] = useState(false);
  const add = async (paths: readonly string[]) => {
    started();
    let last: { id: string } | undefined;
    for (const path of paths) {
      const added = await adding.run({ path });
      if (added.ok) last = added.value;
    }
    if (last && paths.length === 1) open(last.id);
  };
  const handlers = {
    onDragOver: (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDragging(true);
    },
    onDragLeave: (event: DragEvent<HTMLElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
    },
    onDrop: (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDragging(false);
      const files = [...event.dataTransfer.files];
      setNotPdfs(files.filter((file) => !isPdf(file)).map((file) => file.name));
      setFromDevice(!here && files.some(isPdf));
      if (!here) return;
      const paths = files.filter(isPdf).flatMap((file) => client.pathOf(file) ?? []);
      if (paths.length) void add(paths);
    },
  };
  /** What a drop shows: the veil while one is over the window, and its files that aren't PDFs. */
  const shown = (
    <>
      {fromDevice && <ProblemNotice className="pdf-problem" problem={{ message: FROM_DEVICE }} />}
      {notPdfs.length > 0 && (
        <ProblemNotice
          className="pdf-problem"
          problem={{
            message:
              notPdfs.length === 1
                ? `${notPdfs[0]} isn't a PDF.`
                : `${notPdfs.length} of those files aren't PDFs.`,
          }}
        />
      )}
      {/* The offer is the act's: away, the veil says what a drop can't do. */}
      {dragging && (
        <div className="pdf-drop-veil" data-refused={here ? undefined : ""}>
          <span>{here ? "Drop to open" : FROM_DEVICE}</span>
        </div>
      )}
    </>
  );
  // Whether a drop is taken here: what offers one asks this, never its own guess.
  return { adding, add, handlers, shown, here };
}
