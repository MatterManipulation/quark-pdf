# Changes

## Unreleased

- On a phone a document's pages are the screen, as wide as it is. A tap hides everything but the pages, and another or Back brings it back. Two fingers come closer, up to five times, and the page is sharp again once they lift.
- On a phone the bar has the page you are on, Select text, Draw a box and Hand over, which is filled only when a comment is open. Select words or draw a box, and the comment is written in a sheet.
- On a phone a document's comments are the page beside it: tap one to go to its place, or reply, resolve or delete it under its words. A comment on the whole version is written in the bar there.
- What you type on a phone isn't lost: a comment you leave with Back stays on its page, with the bar to go on with it, until you send it or press Cancel. A comment on the whole version stays about the version you began it on.
- On a phone a new version opens at the place you were reading.
- On a phone a swipe from the left edge leaves a long PDF too, also on a page you came closer to.
- On an Android phone whose font size isn't the usual one, holding a word on a page marks that word, not one beside it.
- The library on a phone is a row for each PDF with a small cover, and Open a PDF in the bar. Hold a row for its menu.

## 0.10.0

- A long PDF shows its first page without waiting for the whole file, and the library its covers: only the parts shown are read. If the connection drops while you read, the page you scrolled to fills in soon after it is back. One of up to 30 MB goes on being read while it is open, and once all of it is, a lost connection takes nothing.
- An agent looking at pages of a long version sees them sooner, as only those pages are read.
- The library reads and draws a document's cover as you come near it, not every cover at once: a large library opens in about the time a small one does.
- Reading through a long scanned PDF no longer fills memory: each page is let go once it is out of view, and all of them when the document is closed.
- Pages scanned to JPEG 2000, fax or JBIG2 images are drawn, in the window, on covers and for agents; they were blank. So are the words some older TeX PDFs draw with fax images of their letters.
- The picture of what you mark is several times smaller, so an agent sees eight marked places in one read where a scan's took eight.
- A phone loads Matter sooner, as what draws PDFs is loaded only once one is shown. Pages with many fonts scroll more smoothly, except in Matter's iPhone app.
- The page being read stays in view as the sidebar or the window is resized, and as **Compare** is switched on or off, as when zooming.
- A thread or a page far from the one being read is gone to at once, rather than by sliding past every page between.
- Pages passed in a quick scroll are let go of, rather than kept drawn in memory.
- A publish that answers many comments is done at once: its answers are saved together.
- A box drawn on a scanned page is saved without reading the whole PDF again.
- Agents find words in a PDF of any length in one call: every page that has them, with the passage.
- An agent can quote curly quotes, dashes and ligatures as plain ones without naming the page.
- An agent that reads a long PDF without naming pages gets an outline of a line a page, where each page's length is no longer given. A very long one's fits its answer instead of failing; where lines are too many, it lists one page in every few and says so.
- An agent can read the pages of a very long PDF whose new version changed nearly all of them.

## 0.9.0

- The library shows every computer's PDFs here, each computer's under its name; a document opens and is removed on its own computer, and the **+** at a computer's name opens a PDF there. A computer that can't be reached keeps its PDFs listed, dimmed. With one computer nothing changes.
- Away from a document's computer, its file's line copies its path, and a dropped PDF says it can't be given to a document there. A file chooser that can't open says why.
- Under a finger, a card's Remove and a thread's Resolve are in sight, and every control is a 40 px target. A gone agent's line says "Gone" where its words don't fit.

- Keys chosen for Open a PDF… work while typing a comment.

- Agents can see PDF pages while Matter's window is covered, minimised or hidden, with the same annotations and layers as when it is shown.

- Approval lines keep long or multiline document names on one line with the handback, version and answer clauses intact.

- Approval lines put the document name first. A gone agent’s toolbar label shortens its name with an ellipsis or shows a dot, keeping “is gone” whole.
- Approval lines name what each changing tool will do before it runs.
- Saved data PDF can't read is refused and left as it is, and the words name its file; data a newer version of PDF saved says to update PDF.
- A document can be held beside a Code thread, or wherever a quark holds items: its latest version's pages at the width it has, following each new one, with a press to open it in PDF. An agent shows the one it made there by its id; the picker finds documents by title or file name.
- A held document keeps its **New version** mark until a page of its latest version is drawn, including when the holder switches documents.

- **Hand to** tells the agent that made the document, in its own conversation (a Code thread's, a project's, Matter's), and names it; a PDF you added goes to Matter's agent. An agent that is gone is said, and Matter's agent is offered instead. An agent outside Matter is named as one, reads your comments only if it asks again, and has Matter's agent offered beside it.

- PDF has a page-and-pen icon and named icon controls. **Open a PDF** sits at the library’s head.
- Each cover shows version, date and handoff status beneath it. A first version reads **New**; **Stop waiting** has its own row in narrow sidebars.
- Agent comments, replies and versions name the agent that wrote them. A handoff is one line in the conversation.
- The document toolbar stays on one row in narrow windows, with marking tools as icons and the hand-off button named.
- Enter sends a comment or reply; Shift+Enter starts a new line.
