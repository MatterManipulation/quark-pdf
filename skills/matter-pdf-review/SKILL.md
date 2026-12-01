---
name: matter-pdf-review
description: Use when the person reviews a PDF you make, in Matter, round after round (a report, CV, paper, proposal) - they mark it up and hand it over, you revise. Not for one-off PDF work such as reading, merging or filling forms.
---

# Reviewing a PDF with the person in Matter

Build the PDF however suits the job (Typst, LaTeX, HTML printed by a browser, a script); Matter's PDF quark keeps its versions and the person's comments.

1. Build it to a file, then `matter_pdf_open({path})`. The document follows that file; the answer says how to show it, in PDF's window or beside your Code thread, where a held gluon of kind `document` names the id these tools take.
2. When the person hands it over, Matter tells the agent that made its latest version, in that agent's conversation (Matter's own agent for a PDF the person added). An agent outside Matter can't be told: it reads the feedback when the person says. `matter_pdf_feedback({document})` gives the open threads: the quoted text, or the text under a marked area, and pictures of what they marked on a page. A long review comes in pages: give an answer's `continueFrom` as `from` for the next.
3. Change the source and rebuild the file. While it's with you a rebuild is a draft: check it with `matter_pdf_look({path, pages})` before publishing.
4. `matter_pdf_publish({document, note, replies: [{comment, body}]})` makes the next version and resolves the threads you answer. Nothing to change (a question, a test, "don't change anything")? Publish with `unchanged: true`.

When you comment (`matter_pdf_comment`), quote a few words exactly as the page has them. Matter supplies your name beside comments, replies, versions and hand-off pick-ups; there is no name to give in a tool call.
