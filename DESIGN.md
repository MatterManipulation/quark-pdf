# PDF quark: design

Working on a PDF together: an agent makes it, the person marks it up, the agent
revises it, round after round, and nothing from an earlier round gets lost.

## What it is for

- A person and one or more agents iterate on a PDF (a report, a CV, a paper, a
  deck exported to PDF). The agent produces it with whatever it likes (LaTeX,
  Typst, Pandoc, HTML to PDF, a script); the quark doesn't build PDFs.
- The person reviews in Matter's window: they select text or mark an area and say
  what to change, or leave a note on the whole version.
- The agent reads that feedback (with a picture of exactly what was marked),
  revises, and publishes the next version; the person sees which pages changed.

## Concepts

- **Document**: one PDF being worked on. It usually *follows* a file on disk:
  while following is on and it isn't with an agent, every time that file changes
  into a whole, readable PDF that differs from the latest, it becomes the next
  version. Following is chosen as a document is made (on unless asked off) and
  turned on or off by the person; opening the same file again keeps it as it is.
- **Version**: an immutable copy of the PDF (v1, v2, …) kept in the quark's data
  folder: who made it, a note on what changed, its page count, and the pages whose
  text changed from the version before.
- **Comment**: what the person (or an agent) says about one version, anchored to
  selected text (quote + boxes), an area of a page, or the whole version. Each is a
  thread with replies, open or resolved. The person's on a page carry a snapshot
  of the part they marked, as they saw it, when the page was drawn; one on the
  whole version has none. Feedback sends new threads' pictures unless asked for
  all or none, as many as one answer holds; one left out for room goes first
  in the next. An area keeps the page's text inside it, which
  an agent searches its source for.
- **Hand-off**: the person's "Hand to", which waits for an open thread.
  It tells the document's agent which document needs revision, in that
  agent's own conversation, and shows the person whether an agent has picked
  it up. Any agent may pick it up; the one that did holds it, by Matter's
  stamp, and the line the person reads is of the holder (revising, or gone).
- **The document's agent**: the agent that made its latest version an agent
  made, by an open or a publish, as Matter stamped the call (`Call.agent`:
  its id, kind, name and quark), never a name alone. A document the person
  added has none until an agent publishes to it, and its hand-off goes to
  Matter's own agent. The button names whom it tells, and what kind of agent
  it is ("in Code", "outside Matter") whatever name an outside client gave
  itself. An agent outside Matter can't be told: its hand-off waits for it
  to read the feedback, and the person can take it back. Its session may
  have ended unheard (Matter says an outside agent is gone only in the run
  it left), so Matter's own agent is always offered beside it. One gone for
  good (its conversation deleted, its client left: `Agents.changes`, or
  Matter refusing a tell as `AGENT_GONE`) is said, and the button offers
  Matter's own agent for the person to choose; nothing is told in its
  place. One heard gone whose documents couldn't be saved so is refused
  meanwhile, the person is told, and it is saved with the library's next
  saved change. While an agent has it, only its
  publish makes a version (`matter_pdf_open` answers the document as it is).
  A new version ends it, or an agent's answer when nothing needed changing;
  Stop waiting takes it back, and a draft on disk then becomes the next
  version, as any save does.

## The loop

1. An agent calls `matter_pdf_open` with a PDF's path, or the person drops one
   on the window.
2. The person comments, then hands it to the agent the button names.
3. Matter tells that agent, which calls `matter_pdf_feedback` and gets the open
   threads, new ones flagged, each with its snapshot.
4. The agent rebuilds the followed file, which stays its draft while the document
   is with it (`matter_pdf_look` takes the draft's path), and calls
   `matter_pdf_publish`, which makes the version, with a note and replies that
   resolve the threads it handled;
   or, when nothing needed changing, publishes with `unchanged: true`, which answers
   the threads and ends the hand-off without a version. A reply to a thread the
   person deleted meanwhile is passed over, not the publish.
5. The person is notified (a notification Matter refuses leaves the change
   saved, and is logged), sees the changed pages marked and the replies in their
   threads, and the next round starts.

## Window

- `library`: the documents as cards, each with its first page, latest version and
  state (new version / with an agent). Drop a PDF anywhere, or open one.
- A PDF dropped on the window opens as a document of its own, wherever it
  lands: on the library, or on an open document, which it leaves untouched.
  One handler serves both (`ui/dropping.tsx`); a dropped file that isn't a PDF
  says so.
- `review` `{id, version?, compare?, page?}`: the pages (pdf.js: canvas plus a
  text layer to select from), comment highlights and area marks over them,
  changed pages marked; a version strip; Select text and Draw a box tools; zoom; compare with the
  version before, side by side; "Hand to agent". The sidebar holds the version's
  note and the threads: open first, then resolved, folded except on the
  version that resolved one, so a hand-off's answers are in view as its
  version arrives. A thread's Reply box opens when the person picks the
  thread, never because a reply came. `compare` and `page` are
  params so an agent can open the window on what it changed.
- The `document` gluon, by the document's id: held in another quark (beside
  a Code thread, in a project), it is the latest version's pages at the
  holder's width, fitted as `review` fits them, following each new version,
  with its text selectable to copy. Its holder's head says the version and
  whether an agent has it, beside one icon that opens `review` (Matter's
  frame offers that itself where it frames the box). `describe` answers the
  title and the same line ("v3 · Handed to Matter"); the picker finds a
  document by title or followed file's name, newest first. A removed one says
  so, and a version or followed file that can't be read says why. The place
  is `review` so the kind can be `document`, the word an agent passes.
- The library across computers is the kit's `OnEach` over `useEverywhere`:
  each computer's documents are a shelf of their own (`Shelf`,
  `ui/LibraryView.tsx`), drawn on its computer, in the page's order of computers, in
  one scroll, keyed by computer so one joining or leaving leaves the others'
  as they were (an open ask stays); a computer still read, or one that can't
  be, is `OnEach`'s to say, and so is each computer's name while another is
  listed. A card of another computer's opens its document there, and Remove
  asks and removes there, its ask naming that computer while computers are
  named ("Remove Thesis on tower?"). Its cover is the
  plain sheet: `client` reads the window's own computer's files, inside an
  `On` as outside it, and Matter gives a quark no way to read another
  computer's, so only the window's own computer's cards draw their first page. Open a PDF… in the
  head and a drop make the document on the window's computer. Each heading's +
  (`OnEach`'s `beside`) opens one on its computer: the window's own by the same
  chooser, another's by going to its library with `choose`, as the palette
  does, so the chooser is that computer's. An away computer's shelf, the
  window's own too, is its last read at 70% (as Code's rows): its cards open,
  Remove and the + aren't offered, and with none it says nothing, as that may
  be hours old. With one computer listed nothing is named and nothing dims.
- Where the person isn't at the document's computer (another computer's
  Matter, a phone; `useHere`), the followed file's line is its whole path, its end in sight and selected at a tap, with the kit's `CopyButton` (which says when this device can't copy), instead of a press that shows it in its folder, which would open a window on that computer's own screen. A dropped PDF is never taken, its path being the
  device's; the window says "A file from this device can't be given to a
  document on another computer." Nothing there invites one: the empty
  library's welcome reads "No PDFs yet", and a drag's veil says that line in
  no invitation's colour; one `useHere`, the drop's, decides the offer and
  the act. Open a PDF… is Matter's own chooser of that
  computer's files everywhere; a chooser that can't open says why.
- What failed is said where it was asked, and only the newest: a chooser
  refused after a PDF that couldn't be added says the chooser's words, and
  an add starting clears the chooser's; a Remove that failed says so under
  its own card.

## Agent tools

`matter_pdf_documents` (in pages, newest first), `matter_pdf_open`, `matter_pdf_read` (text per page; a
long document without a range answers with an outline first),
`matter_pdf_look` (pages of a version or of a draft's path, drawn by Matter's
window, 800 px unless asked),
`matter_pdf_feedback` (threads in pages; pictures of new threads only, unless asked for all), `matter_pdf_comment` (anchored by quoting the page's text),
`matter_pdf_reply` (reply, resolve or reopen), and `matter_pdf_publish`. There is
no tool to wait for a hand-off: Matter tells the document's agent of each
one, and the answers of `open` and `publish` say whom the next reaches and how to show the document beside a thread (its gluon). The message's
first line names the document and its open threads in words the person can
read, which is what Matter shows them; its second line tells the agent which
document to read and what hands it back.

An agent's signature comes from `Call.agent`, stamped by Matter through relays:
its supplied name, with `in <quark title>` for a quark's agent and `outside Matter`
for an outside client's (“An agent outside Matter” when it supplied none). Tools take no name. Stored names
stay as they were written, including names entered before this change.

An answer says each thing once: `feedback` answers the threads themselves and
`look` a line saying what follows; the pictures come after the answer, each
after the line naming it. A failure carries what an agent needs to act (the
versions there are, a page count, the file to read instead) as its detail.

A write answers what it did, never what the agent already has: `comment`
where the comment landed, `reply` the reply's id and the thread's status and
count of replies, `publish` the version and the threads it resolved or passed
over, by id. What grows comes in pages, sized so a common library or review is
one answer: `documents` 100 at a time, newest first, and `feedback` 50 threads
at a time in reading order, each within the bytes an answer holds. An answer
that didn't hold them all says which one the next page starts from
(`continueFrom`, given back as `from`) and how many there are from it on.
Reading the feedback is what picks up the hand-off, so they stay one call:
the first page picks it up, once, and the pages read on from it flag as new
what was made since the pick-up before it (`priorPickup`). `read` answers as
many whole pages as fit and says from which page to go on. One thing too
large to send whole is cut, with a note saying so (`cut`), never refused: a
page's text at a line's end (the rest is in its PDF), a thread's earliest
replies, then the text under its area. There is no cursor into a page or a
thread.

## Storage

`library.json` (documents, versions, comments) via `State.stored`; per version
`documents/<doc>/v<n>.pdf` and `v<n>.text.json` (page-text cache, format 2);
snapshots in `snapshots/<comment>.png`. A missing, damaged or undecodable text
cache is read again from its PDF, and kept again if it can be: a cache that
can't be written is logged and the text still returns. The unnumbered library requires its existing `followsChecked: true` stamp; an unstamped library is refused.
Its limit: `library.json` holds every document's
versions and threads, is rewritten at each change and reaches each window
whole, which suits tens of documents; hundreds want SQLite.
`matter_pdf_documents` answers them in pages, newest first.

## Choices

- The backend can't draw pages (no canvas in the quark's process). Snapshots
  are taken in the window when a comment is made; pages an agent asks to see
  wait in the `pages` service's state, which the UI's Controller (mounted
  while the quark runs, its windows open or not, in Matter's own window of
  its computer alone) draws with pdf.js and hands
  back, each drawing by its own calls. These drawings use pdf.js's promise
  scheduler with display intent, so hiding Matter's window doesn't pause
  them or change annotations and layers. If no drawing arrives within 20 s
  (for example while Matter reloads), `matter_pdf_look` gives the PDF's path.
- PDFs' text maps are sometimes wrong (Chrome leaves `€` as its Windows-1252
  code and `fi` in Apple's private-use slot); `src/text.ts` puts those right
  wherever page text is read, in the backend and in the window's quotes.
- A PDF is read in the library's lane, so a long one makes the library's
  other changes wait while it is read: 300 pages of text take 0.3 to 0.4 s
  on one development machine, under load. A look at a followed file has no deadline, so a
  very slow read of one keeps the others waiting as long; Hand to agent and
  following's switch show busy meanwhile.
- A notification announces a change already saved: a refusal (notifications
  off, or too many) is logged and never fails the change, which the caller
  would otherwise repeat.
- **A followed document's latest version is its file.** While it is followed
  and no agent has it, each save of the file into a whole PDF that differs
  from the latest becomes the next version, and a look writes a version, a
  mark or a problem only then; publishing another file turns following off,
  and turning it on again makes the file the latest if it differs. Its folder
  is watched, window open or not: a look comes 300 ms after the first change
  heard and reads the file only when its size, time or inode changed (one
  rewritten in place to the same size within a millisecond isn't noticed),
  and with a window on screen it also looks every 10 s, for what a watch
  can't hear.
- **A hand-off goes to the agent that made the document**: an agent that
  made a PDF and asked the person to mark it up gets the marks back, not
  Matter's own agent in its place. Every agent does what Matter's own can, so the document keeps
  its agent and the button says whom it tells. The window passes the
  document's agent it showed (none included) and the choice, its agent or
  Matter's own: one that changed meanwhile is refused (`AGENT_CHANGED`), and
  one gone is never replaced unasked (`AGENT_GONE`).
- **A held document is read, not reviewed**: a holder, such as a Code
  thread whose agent made the PDF, keeps it beside its work. Comments, marks and
  Hand to need the threads beside the pages; a panel beside a thread is 360 px
  at its least, where the sidebar alone would leave the pages a third of it.
  So a holder gets the pages and a press to PDF's window, where the review is
  whole; nothing is drawn by a second renderer, as it is `Pages`.
- **Open a PDF…** is a command in Matter's palette, with no shortcut of its own.
  It opens the library asking for a PDF (`choose: true`): the library shows
  the file picker once and drops the ask, so going back to it doesn't ask again.
- The palette lists documents newest first. File names are searchable, folders
  tell same-titled documents apart, and documents with an earlier version offer
  Compare. A blank title reads “Untitled PDF”. A long folder keeps its end
  when it is shortened. The index is published at startup and after each
  change to the library; Matter trims what doesn't fit and passes over one
  that hasn't changed. A refused index is logged, and the next change
  publishes again. A saved change's notification opens its
  document; an agent's comment opens the version it is on.

The version strip names the selected version; the sidebar keeps its author, date, note and changed pages. Handoff status appears beside Stop waiting, with a named dot in the toolbar. Below a 280px sidebar width, Stop waiting takes its own row. Whole-version comments name their version once; page comments keep their older-version tag.

Card status sits beside the version and date below the cover. The document toolbar keeps one row: below 600px of document space, Select text and Draw a box become icons with their names on hover or focus. Hand to names whom it tells, cutting the agent's own name first and keeping whose agent it is ("in Code"); below 600px its icon stands for "Hand to", and a gone agent's line keeps its name and "is gone", its quark in the tooltip. Beside the offer of Matter's own, an agent outside Matter's button keeps "outside" alone there, its name in its label and tooltip. Matter's own name is never cut. The version strip keeps one chip in view and scrolls when it runs out of room.

Under a finger (`pointer: coarse`, `ui/styles/touch.css`) nothing hover reveals is out of sight while it is live: a card's Remove and a thread's Resolve were invisible and still pressed. Every control is a 40 px target: Fit, the mark tools, a version's chip (its pill inside a transparent border), a thread's "Page 1", and the followed file's line. Quotes' pins in the margin go side by side wherever their lines are nearer than a pin and its room (22 px of the page as drawn, measured), each in the first column free of them, so no two pins meet at any zoom. A quote's pin takes a finger up and down to 40 px but never sideways, where the pin beside it on its line is, and only into half the room to the nearest pin in its column, so no two targets meet and the rest of the page stays the person's to select or draw on; an area's pin sits on the page's text and stays 18 px, its thread a 40 px row in the sidebar. At a phone's width the version chip is 33 px wide, the row's room going to whom Hand to names. A gone agent's line keeps its name and "is gone" where they fit, then the word "Gone", then the dot alone: it takes only the room the row has left, so it is a dot at 360 px and "Gone" from about 400 px. Selecting text to comment needs a long press on the page's text layer, which isn't proved under a finger: no run so far has made a selection by touch.

`node test/window-layout.mjs <debugging-port>` checks the handoff row in a dev Matter showing a handed-off PDF fixture. It uses the real 224px sidebar at a 360px window width, without an engine.

Library, zoom and comment tools use the kit’s icon-only `Button` with `Tooltip`; comment and zoom controls use its small size. PDF keeps its cover action’s placement and contrast, and its danger and resolve tints.

Backend PDF reads (`src/pdf-text.ts`) return Effects. Each pdf.js loading task is scoped, destroyed before the read settles, with each promise-only library call wrapped where it is used. Page text, metadata fallback and quote boxes keep the same order and rules. A cleanup rejection keeps its typed PDF_IO failure and takes precedence over the read, as before.

A stored shape that changes raises its version and brings older ones to it after a copy (the contract's A stored shape that changes); data from a newer version, or without one, is refused with its data left as it is.
