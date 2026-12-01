# PDF

A quark for Matter: PDFs a person comments on and an agent revises, round after round. `DESIGN.md` says what it is for and records the calls made while building it.

## Working here

- With npm 12 or later (Matter's own is in `<Matter home>/kit/<sha>/bin`) and the installed Matter's `bin` on PATH (`~/.matter/bin` by default): `npm install`, then `npm run validate` (type check, tests, Biome). `npm test` alone while iterating. `matter-quark link` after an npm install or a Matter update.
- The kit is under `node_modules/@matter/<package>/.kit/`: a path the contract names in `src/sdk/` or `src/testing/` is there (the test API is `@matter/testing/.kit/api.ts`).
- Run it in a throwaway Matter, never the person's: `home=$(matter-quark home)`, start Matter on it (macOS: `MATTER_HOME="$home" /Applications/Matter.app/Contents/MacOS/Matter`; Linux: `MATTER_HOME="$home" matter`), then `MATTER_HOME="$home" "$home/bin/matter-quark" dev` installs each change. `"$home/bin/matter-quark" mcp` connects you to that Matter: `matter_window_open` opens the quark, `matter_screenshot` shows you its window. Quit that Matter and remove the home when done.
- `test/fixtures.ts` makes PDFs with pdf-lib and stands in for Matter's pace (`pacedByTest`: following looks only when a test says), palette and agent. `test/pdf.test.ts` runs the built quark in Matter's test host; `test/publish.test.ts` what publish and feedback answer; `test/answers.test.ts` answers over large libraries, reviews and pages (fixtures in `test/large.ts`); `test/races.test.ts` holds a filesystem call at its boundary to act meanwhile; `test/gluon.test.ts` the document gluon through Matter's hub and another quark's agent naming one; `test/window.test.tsx` draws the window on a hand-made port.

## Where things are

- `src/service.ts` declares the window's service and the agents' tools; `src/index.ts` implements the window's, `src/tools.ts` the tools'.
- `src/library.ts` is the library and its lane; `src/versions.ts` documents, versions and following's looks, over `src/following.ts`'s folder watches; `src/comments.ts`, `src/handoff.ts` and `src/publish.ts` the rest of what changes it; `src/feedback.ts` what an agent reads (pure); `src/pictures.ts` pages and marks as images; `src/drawing.ts` pages the window draws for the backend; `src/gluon.ts` each document as a gluon, described as `src/described.ts` says.
- `ui/` is the window: `LibraryView.tsx`, and `DocumentView.tsx` with `Toolbar.tsx`, `Pages.tsx`, `PageView.tsx`, `PageMarks.tsx`, `Threads.tsx` and `Composer.tsx`; `DocumentGluon.tsx` draws a held document with the same `Pages`; `Controller.tsx` draws the pages agents asked to see.

## What it keeps to

- The library's lane is the one owner of a document's existence, its
  versions and its following (`PdfLibrary.serial`): a new version (a
  publish, an open, following), a removal, an agent taking the version
  following just made, and turning following on or off each read what decides
  and write in it, one change at a time. Two versions are never numbered alike, two
  opens of one new file make one document, a removal never deletes what a
  version is being saved into, and a version's file, text and record are one
  change: a caller that stops waiting once it began gets it saved whole.
- What an agent is told (tool descriptions, each answer's `next`, each failure's guidance) is the product: a change to it is checked by watching an agent use it. A tool's description says what it is for and when to use it, in at most two sentences and 240 bytes; a field's meaning is that field's description, recovery the failure's guidance (`test/pdf.test.ts` holds every tool to it).
- A file pdf.js can't read is `PDF_PROTECTED` when pdf.js says it wants a password (its `PasswordException`, never its words: `unread` in `src/pdf-text.ts`), else `NOT_A_PDF`.
- Each place picked in the threads' sidebar (a thread's place, a changed page, the latest version) says so (`useSidebar().picked()`), so a drawer over the page puts itself away; picking a thread to answer it stays in the sidebar.
- The window imports `src/service.ts` and the backend's pure modules, never Node: what needs the disk is the backend's.
- pdf.js in both the window (rendering, text layer) and the backend (text,
  quote boxes, page diffs), bundled; no native packages, so the quark stays
  buildable from its own npm lockfile. The window runs pdf.js on its main thread.
- Agent drawings keep display intent and use the pinned pdf.js render task's
  promise scheduler (`ui/pdfjs.ts`), so they work while Matter is hidden.
  Recheck that internal switch and `test/pdfjs-render.test.ts` when upgrading pdf.js.
- pdf.js's worker is bundled in, not loaded as a file: `ui/pdfjs.ts` and
  `src/pdf-text.ts` import its code and set it as `globalThis.pdfjsWorker`, so
  pdf.js runs it on the same thread, as the bundle carries no worker file.

## How we work

The standards are `node_modules/@matter/sdk/.kit/docs/building-quarks.md`; the contract is `quark-contract.md` beside it, and `matter_quark_guide` is the guide Matter's agent reads. Read the standards before changing code, tests, UI or text, and their Reviewing section before reviewing.

- `main` is what people install, and pushing it publishes. Work on a branch.
- A change in behaviour gets another agent's review before it merges. Fix what a person or an agent would plausibly hit, or what crosses a security boundary; the rest is one line in your report.
- Before "done", look at every surface you touched in a dev Matter, in every state, dark and light, narrow and wide. What a tool call leaves in a conversation is a surface: have an agent use the tools and read its whole reply.
- Agents and people do the same things. Every act on the work has its tool, one act per tool, and a tool's answer names what acts on it next. No tool for what only arranges the person's view. Only approvals stay the person's.
- Less machinery: the smallest change that makes the product true, also against a reviewer's fuller proposal. A rare edge gets a sentence, not code.
- A rebuild keeps what it had. Set the old tools and behaviours beside the new before calling it done.
- Versioned stored shapes. A shape that changes raises its version and brings each older one to it after a copy; a file from a newer version, or without one, is refused unchanged with a coded failure (the contract's A stored shape that changes, and A database of its own).
- No slop. Plain words, one idea per sentence, nothing said twice. An action is a plain verb and its object ("Generate name").
- The README is for someone choosing and using the quark; `AGENTS.md`, `DESIGN.md` and `docs/` are for building it. Tool descriptions, guidance and the skill change in the same commit as the behaviour.
- Never touch the person's own Matter, its home or any quark's data there. Stop only processes you started, by PID. Never print a secret.
- Say "done" or "confirmed" only for what you ran or traced, and say what you didn't run.

### Publishing

Matter's own marketplace (`MatterManipulation/quarks`) lists this repository. People install from `main`; `README.md` and any `screenshots/` make its page. Matter offers an update whenever `main` changes, whatever `version` says: raise the version in the push that publishes.
