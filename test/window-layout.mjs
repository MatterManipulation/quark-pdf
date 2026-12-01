// With the dev Matter showing a handed-off PDF, checks the sidebar's real CSS.
// No engine is needed. Run: node test/window-layout.mjs <debugging-port>
import assert from "node:assert/strict";

const port = Number(process.argv[2]);
assert(Number.isInteger(port) && port > 0, "Give your dev Matter's debugging port");
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const target = targets.find((page) => page.url.startsWith("app://matter/"));
assert(target, "Your dev Matter must be open");
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve) => socket.addEventListener("open", resolve, { once: true }));
let next = 0;
const waiting = new Map();
socket.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  if (message.id) waiting.get(message.id)?.(message);
});
const send = (method, params = {}) =>
  new Promise((resolve) => {
    const id = ++next;
    waiting.set(id, resolve);
    socket.send(JSON.stringify({ id, method, params }));
  });
try {
  await send("Emulation.setDeviceMetricsOverride", {
    width: 360,
    height: 800,
    deviceScaleFactor: 1,
    mobile: false,
  });
  const result = await send("Runtime.evaluate", {
    awaitPromise: true,
    returnByValue: true,
    expression: `(async () => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const side = [...document.querySelectorAll('.pdf-side')].find(el => el.getBoundingClientRect().width);
      if (!side) throw Error('Show the handed-off PDF first');
      if (side.closest('[inert]')) {
        [...document.querySelectorAll('button[aria-label="Show sidebar"]')].find(el => el.getBoundingClientRect().width)?.click();
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      }
      const text = side.querySelector('.pdf-handoff-text');
      const button = [...side.querySelectorAll('button')].find(el => el.textContent === 'Stop waiting');
      if (!text || !button) throw Error('The PDF needs a handoff fixture');
      const status = text.getBoundingClientRect(), action = button.getBoundingClientRect();
      return { width: side.getBoundingClientRect().width, ownRow: action.top >= status.bottom,
        time: getComputedStyle(text.querySelector('.pdf-faint')).whiteSpace };
    })()`,
  });
  assert(!result.exceptionDetails && !result.result?.exceptionDetails, "Show the handoff sidebar");
  const layout = result.result.result.value;
  assert(layout.width >= 224 && layout.width < 280, "Use the supported narrow sidebar");
  assert(layout.ownRow, "Stop waiting must have its own row below the status");
  assert.equal(layout.time, "nowrap", "Keep the time together");
  console.log("Narrow handoff layout passed", layout);
} finally {
  await send("Emulation.clearDeviceMetricsOverride");
  socket.close();
}
