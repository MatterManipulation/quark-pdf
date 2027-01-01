# PDF

PDFs a person comments on and an agent revises round after round. Code, types, Biome, and tests are the reference.

- **No agent-facing prose docs:** do not create or expand `AGENTS.md`, `DESIGN.md`, or internal `docs/` maps or checklists without checking with Alex first.

## Working here

- With npm 12+ and `~/.matter/bin` on `PATH`: `npm install`, `npm run validate` (`npm test` while iterating; `matter-quark link` after installs or Matter updates). Kit docs live under `node_modules/@matter/sdk/.kit/docs/` (`quark-contract.md`, `building-quarks.md`).
- **Throwaway Matter only:** `home=$(matter-quark home)`, start Matter with `MATTER_HOME="$home"`, then `MATTER_HOME="$home" "$home/bin/matter-quark" dev` and `"$home/bin/matter-quark" mcp`. Never touch `~/.matter` or the person's Matter; stop only processes you started, by PID; never print secrets.
- **Tests:** `test/fixtures.ts` generates PDFs with `pdf-lib` on `TestClock` (`test/pdf.test.ts`, `test/publish.test.ts`, `test/answers.test.ts`, `test/races.test.ts`, `test/gluon.test.ts`, `test/window.test.tsx`).

## Non-obvious traps

- The window loads `pdf.js` and its worker on first use, as files `quark.json` carries (`ui/carried-pdfjs.ts`), so Matter starts without them; the backend bundles its own copy with the worker inlined via `globalThis.pdfjsWorker` (`src/pdf-text.ts`). Keep no native dependencies so the quark builds from its own lockfile.
- Agent drawings rely on the pinned `pdf.js` render task's promise scheduler (`ui/pdfjs.ts`) so they work while Matter is hidden — recheck that switch and `test/pdfjs-render.test.ts` on `pdf.js` upgrades.
- `PdfLibrary.serial` serializes document creation, versions, following, and removals (`src/library.ts`).
- Window code never imports Node; password errors map from pdf.js's `PasswordException` to `PDF_PROTECTED` (`src/pdf-text.ts`), never error message text.

## Git and publishing

- Work on a branch; commit locally, push only when asked. Keep tool descriptions, failure guidance, and `skills/` updated with behavior changes.
- `MatterManipulation/quarks` pins a commit: raise `version`, merge to `main`, then move the pin.
