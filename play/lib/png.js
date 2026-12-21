// PNG chunk reading and writing, and a small RGBA encoder. Runs in browsers and in Node 22+.
const SIG = [137, 80, 78, 71, 13, 10, 26, 10];
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
export function crc32(bytes) { let c = 0xffffffff; for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

export function isPng(bytes) { return bytes.length > 8 && SIG.every((b, i) => bytes[i] === b); }

// Returns [{type, data, start, end}] and checks every CRC. Throws on anything malformed.
export function readChunks(bytes) {
  if (!isPng(bytes)) throw new Error("Not a PNG file.");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = []; let p = 8;
  while (p < bytes.length) {
    if (p + 12 > bytes.length) throw new Error("PNG ends in the middle of a chunk.");
    const len = dv.getUint32(p); const type = String.fromCharCode(...bytes.subarray(p + 4, p + 8));
    if (p + 12 + len > bytes.length) throw new Error(`PNG chunk ${type} runs past the end of the file.`);
    const data = bytes.subarray(p + 8, p + 8 + len);
    if (crc32(bytes.subarray(p + 4, p + 8 + len)) !== dv.getUint32(p + 8 + len)) throw new Error(`PNG chunk ${type} failed its checksum.`);
    out.push({ type, data, start: p, end: p + 12 + len });
    p += 12 + len;
    if (type === "IEND") break;
  }
  if (!out.length || out[0].type !== "IHDR" || out[out.length - 1].type !== "IEND") throw new Error("PNG is missing IHDR or IEND.");
  return out;
}

export function makeChunk(type, data) {
  const out = new Uint8Array(12 + data.length); const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length); for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8); dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

// Puts (or replaces) one chunk of `type` just before IEND.
export function withChunk(png, type, data) {
  const chunks = readChunks(png).filter((c) => c.type !== type);
  const parts = [Uint8Array.from(SIG)];
  for (const c of chunks) { if (c.type === "IEND") parts.push(makeChunk(type, data)); parts.push(png.subarray(c.start, c.end)); }
  return concat(parts);
}
export function findChunk(png, type) { const c = readChunks(png).find((x) => x.type === type); return c ? c.data : null; }

export function concat(parts) { const n = parts.reduce((a, p) => a + p.length, 0); const out = new Uint8Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; }

async function zlib(bytes) {
  const cs = new CompressionStream("deflate");
  const res = new Response(new Blob([bytes]).stream().pipeThrough(cs));
  return new Uint8Array(await res.arrayBuffer());
}
export async function inflate(bytes) {
  const ds = new DecompressionStream("deflate");
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(ds)).arrayBuffer());
}

// Encodes RGBA pixels (width*height*4) as an 8-bit RGBA PNG, optionally scaled up by an integer.
export async function encodeRgba(rgba, width, height, scale = 1) {
  const w = width * scale, h = height * scale, row = w * 4 + 1, raw = new Uint8Array(row * h);
  for (let y = 0; y < h; y++) {
    raw[y * row] = 0; const sy = Math.floor(y / scale);
    for (let x = 0; x < w; x++) { const s = (sy * width + Math.floor(x / scale)) * 4, d = y * row + 1 + x * 4; raw[d] = rgba[s]; raw[d + 1] = rgba[s + 1]; raw[d + 2] = rgba[s + 2]; raw[d + 3] = 255; }
  }
  const ihdr = new Uint8Array(13); const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w); dv.setUint32(4, h); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return concat([Uint8Array.from(SIG), makeChunk("IHDR", ihdr), makeChunk("IDAT", await zlib(raw)), makeChunk("IEND", new Uint8Array(0))]);
}
