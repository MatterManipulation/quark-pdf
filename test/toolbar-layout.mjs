// With a gone agent's PDF in a dev Matter: node test/toolbar-layout.mjs <debug-port> [pane-width]
// Checks real text geometry; jsdom cannot measure ellipsis or container queries.
import assert from "node:assert/strict";

const [port, width = "360"] = process.argv.slice(2);
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const target = targets.find((page) => page.url.startsWith("app://matter/"));
assert(target, "Open your development Matter first");
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve) => socket.addEventListener("open", resolve, { once: true }));
let next = 0;
const waiting = new Map();
socket.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  if (message.id) waiting.get(message.id)?.(message);
});
try {
  const result = await new Promise((resolve) => {
    waiting.set(++next, resolve);
    socket.send(
      JSON.stringify({
        id: next,
        method: "Runtime.evaluate",
        params: {
          returnByValue: true,
          expression: `(() => {
        const gone = [...document.querySelectorAll('.pdf-agent-gone')].find(el => el.getBoundingClientRect().width);
        if (!gone) throw Error('Show a PDF whose agent is gone');
        const toolbar = gone.closest('.pdf-toolbar');
        const pane = gone.closest('[data-window-id]').querySelector('.floating-window');
        const suffix = [...gone.querySelectorAll('span')].find(el => el.textContent === ' is gone');
        if (!suffix) throw Error('The status needs its gone suffix');
        const hidden = el => {
          for (let p=el; p && p!==gone; p=p.parentElement) if (getComputedStyle(p).display === 'none') return true;
          return false;
        };
        const box = gone.getBoundingClientRect();
        const range = document.createRange(); range.selectNodeContents(suffix);
        const words = range.getBoundingClientRect();
        const dot = gone.querySelector('[data-state="gone"]')?.getBoundingClientRect();
        const name = gone.querySelector('.pdf-agent-name');
        return {
          pane: pane.getBoundingClientRect().width,
          fitsToolbar: box.right <= toolbar.getBoundingClientRect().right,
          suffixHidden: hidden(suffix),
          suffixWhole: words.width > 0 && words.left >= box.left && words.right <= box.right,
          nameEllipsis: name && getComputedStyle(name).textOverflow === 'ellipsis',
          dotWhole: !!dot && dot.width > 0 && dot.left >= box.left && dot.right <= box.right,
          accessibleName: gone.getAttribute('aria-label'),
        };
      })()`,
        },
      }),
    );
  });
  assert(!result.result?.exceptionDetails, "Show the PDF's gone-agent toolbar");
  const layout = result.result.result.value;
  assert(
    Math.abs(layout.pane - Number(width)) <= 1,
    `Use a ${width} px pane, not the whole app window`,
  );
  assert(layout.fitsToolbar, "The gone status must stay in its toolbar");
  if (layout.suffixHidden) assert(layout.dotWhole, "A hidden label leaves a whole gone dot");
  else {
    assert(layout.suffixWhole, 'Keep " is gone" whole, without clipping at either end');
    assert(layout.nameEllipsis, "Shorten the name with an ellipsis");
  }
  assert(
    layout.accessibleName?.endsWith(" is gone"),
    "The full status remains accessible in dot-only form",
  );
  console.log("Gone-agent toolbar layout passed", layout);
} finally {
  socket.close();
}
