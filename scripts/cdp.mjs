// Dev utility: minimal CDP driver for screenshotting/driving the launcher UI.
// Usage:
//   node scripts/cdp.mjs shot <port> <outfile>            # full-page screenshot
//   node scripts/cdp.mjs eval <port> '<js>'               # Runtime.evaluate (async)
//   node scripts/cdp.mjs shot-eval <port> <file> '<js>'   # eval, wait 400ms, screenshot

import { writeFileSync } from "node:fs";

const [cmd, port, arg1, arg2] = process.argv.slice(2);

function listTargets(httpPort) {
  return fetch(`http://127.0.0.1:${httpPort}/json/list`).then((r) => r.json());
}

const targets = await listTargets(port);
const page = targets.find((t) => t.type === "page");
if (!page) throw new Error("No page target");
// Browser-domain commands (window bounds) need the browser-level endpoint;
// page commands work on the page session. Connect accordingly.
const isBrowserCmd = cmd === "bounds";
const version = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json());
const wsUrl = isBrowserCmd ? version.webSocketDebuggerUrl : page.webSocketDebuggerUrl;
if (isBrowserCmd) {
  // Attach to the page first so Browser.getWindowForTarget resolves to it.
  // (Browser endpoint defaults to the focused window — the only one here.)
}
// Node >= 22 ships a global EventTarget-style WebSocket client — no dependency.
const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => {
  ws.addEventListener("open", res, { once: true });
  ws.addEventListener("error", rej, { once: true });
});

let seq = 0;
const pending = new Map();
ws.addEventListener("message", (event) => {
  const msg = JSON.parse(String(event.data));
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error)));
    else resolve(msg.result);
  }
});

function send(method, params = {}) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const res = await send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (res.exceptionDetails) {
    throw new Error(res.exceptionDetails.exception?.description ?? "Evaluate failed");
  }
  return res.result?.value;
}

if (cmd === "shot") {
  await send("Page.enable");
  const { data } = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(arg1, Buffer.from(data, "base64"));
  console.log(`saved ${arg1}`);
} else if (cmd === "eval") {
  console.log(JSON.stringify(await evaluate(arg1)) ?? "undefined");
} else if (cmd === "shot-eval") {
  await evaluate(arg2);
  await new Promise((r) => setTimeout(r, 450));
  await send("Page.enable");
  const { data } = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(arg1, Buffer.from(data, "base64"));
  console.log(`saved ${arg1}`);
} else if (cmd === "bounds") {
  // bounds <port> <width>x<height>  (or "max" / "restore")
  const { windowId } = await send("Browser.getWindowForTarget");
  const current = await send("Browser.getWindowBounds", { windowId });
  const spec = arg1;
  if (spec === "max") {
    await send("Browser.setWindowBounds", { windowId, bounds: { windowState: "maximized" } });
  } else if (spec === "restore") {
    await send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } });
  } else {
    const [width, height] = spec.split("x").map(Number);
    if (current.bounds.windowState !== "normal") {
      await send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } });
    }
    await send("Browser.setWindowBounds", { windowId, bounds: { width, height } });
  }
  await new Promise((r) => setTimeout(r, 500));
  const after = await send("Browser.getWindowBounds", { windowId });
  console.log(JSON.stringify(after.bounds));
} else if (cmd === "dpi") {
  // dpi <port> <scale> — emulate device scale factor, screenshot, reset
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", {
    width: 1100,
    height: 740,
    deviceScaleFactor: Number(arg1),
    mobile: false,
  });
  await new Promise((r) => setTimeout(r, 700));
  const { data } = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(arg2, Buffer.from(data, "base64"));
  await send("Emulation.clearDeviceMetricsOverride");
  console.log(`saved ${arg2} (dsf ${arg1})`);
} else {
  throw new Error(`Unknown command: ${cmd}`);
}

ws.close();
