#!/usr/bin/env node
// Packs a rules-engine .wasm into an OmniForge OFC1 PNG cartridge. The cover is the engine's own
// frame on its first tick, so the picture comes from the game itself.
// Usage: node scripts/build_cart.mjs <engine.wasm> <out.png> --title "Prime Steps" --seed 2026
import fs from "node:fs";
import { Engine } from "../play/lib/engine.js";
import { encodeRgba } from "../play/lib/png.js";
import { buildCart, readCart } from "../play/lib/cart.js";

const [wasmPath, outPath, ...rest] = process.argv.slice(2);
if (!wasmPath || !outPath) { console.error("Usage: build_cart.mjs <engine.wasm> <out.png> [--title T] [--seed N]"); process.exit(2); }
const opt = (k, d) => { const i = rest.indexOf(k); return i >= 0 ? rest[i + 1] : d; };
const title = opt("--title", "Untitled"), seed = Number(opt("--seed", "1")) >>> 0;
const wasm = new Uint8Array(fs.readFileSync(wasmPath));

const eng = await Engine.create(wasm);
eng.init(seed);
eng.step(0);
const cover = await encodeRgba(eng.frame(), eng.width, eng.height, 3);

const manifest = {
  title,
  author: "TensorRent / OmniForge",
  version: opt("--version", "1.0.0"),
  license: "SIP License v1.1",
  engine: { abi: 1, part: "engine.wasm", seed, fps: 60, width: eng.width, height: eng.height },
  controls: { up: 1, down: 2, left: 4, right: 8, action: 16 },
  help: opt("--help", ""),
};
const png = await buildCart(cover, manifest, [{ name: "engine.wasm", bytes: wasm }]);
const check = await readCart(png);
fs.writeFileSync(outPath, png);
console.log(`Wrote ${outPath}: ${png.length} bytes, cartridge id ${check.id}`);
