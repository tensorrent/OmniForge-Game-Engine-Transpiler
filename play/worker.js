// The player's sandbox. The engine lives here, off the page, and only trades messages.
import { Engine } from "./lib/engine.js";
let eng = null;
self.onmessage = async ({ data: m }) => {
  try {
    if (m.op === "boot") { eng = await Engine.create(m.wasm); eng.init(m.seed); eng.step(0); }
    else if (m.op === "step") { for (let i = 0; i < m.inputs.length; i++) eng.step(m.inputs[i]); }
    else if (m.op === "reset") { eng.init(m.seed); eng.step(0); }
    else if (m.op === "load") { if (!eng.load(m.state)) { self.postMessage({ id: m.id, error: "This save doesn't fit this cartridge, or it was changed." }); return; } }
    const reply = { id: m.id, tick: eng.tick, w: eng.width, h: eng.height, frame: eng.frame() };
    if (m.op === "state" || m.wantState) reply.state = eng.state();
    self.postMessage(reply, [reply.frame.buffer]);
  } catch (err) { self.postMessage({ id: m.id, error: String(err && err.message || err) }); }
};
