import { useCall } from "@matter/sdk/window";
import { ProblemNotice, WindowDock } from "@matter/ui";
import type { PdfDocument } from "../../src/model.js";
import { pdfService } from "../../src/service.js";
import { begunAt, useDraft } from "./drafts.js";

/** The bar of a document's comments: a comment on all of a version (the
 * latest for undefined), which is about no place on a page. Begun on one, it
 * is about that one, whichever is shown when it is sent. */
export function NoteDock({
  doc,
  version: shown = doc.versions.at(-1)?.n,
}: {
  doc: Readonly<PdfDocument>;
  version: number | undefined;
}) {
  const commenting = useCall(pdfService.comment);
  const key = `note/${doc.id}`;
  const version = begunAt(key)?.version ?? shown;
  const [words, setWords] = useDraft(key, version === undefined ? {} : { version });
  if (version === undefined) return null;
  const label = `A comment on all of v${version}`;
  const send = async () => {
    const body = words.trim();
    if (!body) return;
    const made = await commenting.run({
      document: doc.id,
      version,
      anchor: { kind: "version" },
      body,
    });
    if (made.ok) setWords("");
  };
  return (
    <>
      <ProblemNotice className="pdf-problem" problem={commenting.problem} />
      <WindowDock
        label={label}
        lead={{
          label: "Comment",
          icon: "arrowUp",
          busy: commenting.busy,
          waiting: words.trim() !== "",
          ...(words.trim() ? {} : { disabled: "Write a comment first" }),
          onSelect: () => void send(),
        }}
      >
        {version !== shown && <span className="pdf-note-on">v{version}</span>}
        <input
          className="pdf-note"
          aria-label={label}
          placeholder={label}
          enterKeyHint="send"
          autoComplete="off"
          value={words}
          onChange={(event) => setWords(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) void send();
          }}
        />
      </WindowDock>
    </>
  );
}
