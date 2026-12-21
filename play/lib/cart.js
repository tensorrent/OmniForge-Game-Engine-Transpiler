// OmniForge open cartridge format, version OFC1, and save format OFS1.
// A cartridge is an ordinary PNG (its picture is the cover) with one private ancillary chunk, "omCt":
//   "OFC1" | u32 big-endian manifest length | manifest JSON (UTF-8) | part bytes
// The manifest lists every part with its offset (from the start of the part bytes), length and
// SHA-256. The player refuses a cartridge whose parts don't match. The cartridge id is the SHA-256 of
// the whole chunk, so recompressing the cover picture doesn't change it.
// A save is a PNG (its picture is the moment it was saved) with chunk "omSv":
//   "OFS1" | u32 big-endian header length | header JSON | engine state bytes
import { readChunks, withChunk, findChunk, concat, encodeRgba } from "./png.js";

export const CART_CHUNK = "omCt";
export const SAVE_CHUNK = "omSv";
const enc = new TextEncoder(), dec = new TextDecoder();

export async function sha256Hex(bytes) {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...h].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function frame(magic, header, body) {
  const hj = enc.encode(JSON.stringify(header)), head = new Uint8Array(8);
  head.set(enc.encode(magic)); new DataView(head.buffer).setUint32(4, hj.length);
  return concat([head, hj, body]);
}
function unframe(data, magic, what) {
  if (data.length < 8 || dec.decode(data.subarray(0, 4)) !== magic) throw new Error(`This PNG has no OmniForge ${what} data.`);
  const n = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(4);
  if (8 + n > data.length) throw new Error(`The ${what} header runs past its data.`);
  let header; try { header = JSON.parse(dec.decode(data.subarray(8, 8 + n))); } catch { throw new Error(`The ${what} header isn't valid JSON.`); }
  return { header, body: data.subarray(8 + n) };
}

// parts: [{name, bytes}], manifest: everything else (title, engine, ...)
export async function buildCart(coverPng, manifest, parts) {
  let off = 0; const list = [];
  for (const p of parts) { list.push({ name: p.name, offset: off, length: p.bytes.length, sha256: await sha256Hex(p.bytes) }); off += p.bytes.length; }
  const data = frame("OFC1", { format: "OFC1", ...manifest, parts: list }, concat(parts.map((p) => p.bytes)));
  return withChunk(coverPng, CART_CHUNK, data);
}

export async function readCart(png) {
  readChunks(png); // checks CRCs
  const data = findChunk(png, CART_CHUNK);
  if (!data) throw new Error("This PNG isn't an OmniForge cartridge (no cartridge data inside).");
  const { header, body } = unframe(data, "OFC1", "cartridge");
  if (header.format !== "OFC1" || !Array.isArray(header.parts)) throw new Error("Unknown cartridge format.");
  const parts = {};
  for (const p of header.parts) {
    if (!(Number.isInteger(p.offset) && Number.isInteger(p.length) && p.offset >= 0 && p.length >= 0 && p.offset + p.length <= body.length)) throw new Error(`Part ${p.name} lies outside the cartridge.`);
    const bytes = body.subarray(p.offset, p.offset + p.length);
    const got = await sha256Hex(bytes);
    if (got !== p.sha256) throw new Error(`Part ${p.name} doesn't match its SHA-256. The cartridge was changed or damaged.`);
    parts[p.name] = bytes;
  }
  const engine = header.engine || {};
  if (engine.abi !== 1 || !parts[engine.part]) throw new Error("This cartridge needs an engine this player doesn't support yet.");
  return { id: await sha256Hex(data), manifest: header, parts, engineBytes: parts[engine.part] };
}

export async function buildSavePng({ cartId, cartTitle, tick, state, rgba, width, height }) {
  const header = { format: "OFS1", cart: cartId, title: cartTitle || "", tick, state_sha256: await sha256Hex(state), created: new Date().toISOString() };
  const cover = await encodeRgba(rgba, width, height, 2);
  return withChunk(cover, SAVE_CHUNK, frame("OFS1", header, state));
}

export async function readSavePng(png) {
  readChunks(png);
  const data = findChunk(png, SAVE_CHUNK);
  if (!data) throw new Error("This PNG isn't an OmniForge save.");
  const { header, body } = unframe(data, "OFS1", "save");
  if (header.format !== "OFS1" || !/^[0-9a-f]{64}$/.test(header.cart || "")) throw new Error("Unknown save format.");
  if ((await sha256Hex(body)) !== header.state_sha256) throw new Error("The save data doesn't match its SHA-256.");
  return { cartId: header.cart, tick: header.tick, state: new Uint8Array(body), header };
}

// Save links: "#s=" + base64url( 1 | 32-byte cart id | state ). About 460 characters for the demo.
const b64url = (b) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
export function encodeSaveLink(cartId, state) {
  const id = Uint8Array.from(cartId.match(/../g).map((h) => parseInt(h, 16)));
  return b64url(concat([Uint8Array.of(1), id, state]));
}
export function decodeSaveLink(s) {
  let b; try { b = unb64url(s); } catch { throw new Error("The save link is damaged."); }
  if (b.length < 34 || b[0] !== 1) throw new Error("The save link is damaged or from a newer player.");
  return { cartId: [...b.subarray(1, 33)].map((x) => x.toString(16).padStart(2, "0")).join(""), state: b.subarray(33) };
}
