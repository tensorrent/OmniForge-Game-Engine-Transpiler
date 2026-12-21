#!/usr/bin/env node
// Checks the OmniForge Player's cartridge, engine and save code without a browser.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Engine } from "../play/lib/engine.js";
import { readCart, buildSavePng, readSavePng, encodeSaveLink, decodeSaveLink, sha256Hex, CART_CHUNK } from "../play/lib/cart.js";
import { readChunks, withChunk, findChunk, encodeRgba } from "../play/lib/png.js";

const root = path.resolve(new URL("..", import.meta.url).pathname);
const cartBytes = new Uint8Array(fs.readFileSync(path.join(root, "play/carts/prime-steps.png")));
let n = 0; const ok = (msg) => console.log(`  ✓ ${msg}`, ++n && "");

// 1. Cartridge reads, parts match their hashes, manifest is complete.
const cart = await readCart(cartBytes);
assert.match(cart.id, /^[0-9a-f]{64}$/);
assert.equal(cart.manifest.engine.abi, 1);
assert.ok(cart.manifest.title && cart.manifest.engine.part === "engine.wasm");
ok(`demo cartridge reads; id ${cart.id.slice(0, 16)}…, engine ${cart.engineBytes.length} bytes`);

// 2. A changed part byte is refused; a changed CRC is refused.
{
  const data = findChunk(cartBytes, CART_CHUNK).slice(); data[data.length - 10] ^= 1;
  await assert.rejects(readCart(withChunk(cartBytes, CART_CHUNK, data)), /SHA-256/);
  const broken = cartBytes.slice(); broken[40] ^= 1;
  await assert.rejects(readCart(broken), /checksum|PNG/);
  ok("a changed engine byte or a damaged chunk is refused");
}

// 3. The engine gets no imports and runs deterministically.
const script = (t) => [0, 8, 0, 2, 0, 8, 8, 0, 2, 0, 4, 0, 1, 0, 16][t % 15] * ((t % 7) < 3 ? 1 : 0);
async function run(ticks, from = null) {
  const e = await Engine.create(cart.engineBytes);
  e.init(cart.manifest.engine.seed);
  if (from) assert.equal(e.load(from.state), true, "load accepted");
  const start = from ? from.tick : 0;
  for (let t = start; t < start + ticks; t++) e.step(script(t));
  return { e, frame: await sha256Hex(e.frame()), state: e.state(), tick: e.tick };
}
const a = await run(900), b = await run(900);
assert.equal(a.frame, b.frame); assert.deepEqual(a.state, b.state); assert.equal(a.tick, b.tick);
assert.equal(WebAssembly.Module.imports(await WebAssembly.compile(cart.engineBytes)).length, 0);
ok("no imports; same seed and inputs give the same frame and state after 900 steps");

// 4. Save at tick 450, resume in a fresh engine, end where an unbroken run ends.
{
  const half = await run(450);
  const resumed = await run(450, { state: half.state, tick: 450 });
  assert.equal(resumed.frame, a.frame); assert.deepEqual(resumed.state, a.state);
  ok("save after 450 steps and resume in a fresh engine matches the unbroken run byte for byte");
}

// 5. A tampered save is refused and the running game is left as it was.
{
  const { e, state } = await run(300);
  const before = e.state(); const bad = state.slice(); bad[80] ^= 1;
  assert.equal(e.load(bad), false); assert.deepEqual(e.state(), before);
  assert.equal(e.load(state.slice(0, 10)), false);
  ok("a changed or short save is refused and the game keeps its state");
}

// 6. Save PNG and save link round trips.
{
  const { e, state, tick } = await run(321);
  const png = await buildSavePng({ cartId: cart.id, cartTitle: cart.manifest.title, tick, state, rgba: e.frame(), width: e.width, height: e.height });
  readChunks(png);
  const back = await readSavePng(png);
  assert.equal(back.cartId, cart.id); assert.equal(back.tick, tick); assert.deepEqual(back.state, state);
  const link = encodeSaveLink(cart.id, state);
  assert.ok(/^[A-Za-z0-9_-]+$/.test(link) && link.length < 1000, `link length ${link.length}`);
  const dl = decodeSaveLink(link); assert.equal(dl.cartId, cart.id); assert.deepEqual(dl.state, state);
  const tampered = png.slice(); const d = findChunk(tampered, "omSv"); d[d.length - 1] ^= 1;
  // the chunk CRC now fails, which readSavePng reports
  await assert.rejects(readSavePng(tampered));
  ok(`save PNG (${png.length} bytes) and save link (${link.length} characters) give back the exact state`);
}

// 7. The PNG encoder makes a valid image.
{
  const px = new Uint8Array(4 * 4 * 4).fill(200);
  const img = await encodeRgba(px, 4, 4, 2);
  const ch = readChunks(img); assert.equal(ch[0].type, "IHDR"); assert.equal(new DataView(ch[0].data.buffer, ch[0].data.byteOffset).getUint32(0), 8);
  ok("PNG encoder writes a valid 8x8 image from 4x4 pixels at scale 2");
}

// 8. Hostile engines: one that asks for outside access, and one missing the player's exports.
{
  const withImport = Uint8Array.from([0,97,115,109,1,0,0,0, 1,4,1,96,0,0, 2,9,1,3,101,110,118,1,102,0,0]);
  await assert.rejects(Engine.create(withImport), /outside access/);
  const bare = Uint8Array.from([0,97,115,109,1,0,0,0]);
  await assert.rejects(Engine.create(bare), /missing/);
  await assert.rejects(Engine.create(Uint8Array.from([1, 2, 3])));
  ok("an engine that asks for imports, one missing exports, and garbage bytes are all refused");
}

// 9. Every page's local script, style and link targets exist.
for (const page of ["play/index.html", "convert/index.html", "support/index.html", "account/index.html"]) {
  const html = fs.readFileSync(path.join(root, page), "utf8");
  for (const m of html.matchAll(/(?:src|href)="(\.{1,2}\/[^"#?]*)"/g)) {
    let ref = m[1]; const target = path.join(root, path.dirname(page), ref);
    const p = fs.existsSync(target) && fs.statSync(target).isDirectory() ? path.join(target, "index.html") : target;
    assert.ok(fs.existsSync(p), `${page} points at a missing file: ${ref}`);
  }
  assert.ok(!/(?:src|href)="\/[^/]/.test(html), `${page} must use relative paths for GitHub Pages`);
}
ok("player, waitlist, support and account pages only point at files that exist, with relative paths");

console.log(`✅ VERIFY PLAYER PASSED (${n} checks).`);
