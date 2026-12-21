// OmniForge Player: loads an OFC1 PNG cartridge, runs its engine in a worker, and handles saves.
import { mountChrome, config } from "../app/site.js";
import { readChunks } from "./lib/png.js";
import { listAccountSaves, putAccountSave, deleteAccountSave } from "./lib/account-saves.js";
import { account, onAccount } from "../app/site.js";
import { readCart, buildSavePng, readSavePng, encodeSaveLink, decodeSaveLink, CART_CHUNK, SAVE_CHUNK } from "./lib/cart.js";

mountChrome("play");
const $ = (id) => document.getElementById(id);
const canvas = $("screen"), ctx = canvas.getContext("2d");
const DEFAULT_CART = "./carts/prime-steps.png";
const STEP_MS = 1000 / 60, WATCHDOG_MS = 2000, BOOT_MS = 15000, MAX_CART = 64 * 1024 * 1024;

let cartBytes = null, blobUrls = [], cart = null, worker = null, running = false, pending = null, lastTick = 0, input = 0, latched = 0, acc = 0, last = 0, latest = null, nextId = 1;
const waiters = new Map();

function say(text, kind = "") { const m = $("msg"); m.textContent = text; m.className = "notice " + kind; m.hidden = !text; }
function status(text) { $("status").textContent = text; }
function enable(on) { for (const id of ["pause", "reset", "quicksave", "savepng", "savelink"]) $(id).disabled = !on; }
function tickText(t) { $("tick").textContent = t; }

// ---------- worker plumbing ----------
function call(msg, transfer = [], timeoutMs = WATCHDOG_MS) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => { waiters.delete(id); stopWorker(); reject(new Error("The cartridge stopped responding, so the player stopped it. Press Restart to start it again.")); }, timeoutMs);
    waiters.set(id, { resolve, reject, timer });
    worker.postMessage({ ...msg, id }, transfer);
  });
}
function startWorker() {
  stopWorker();
  worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
  worker.onmessage = ({ data }) => {
    const w = waiters.get(data.id); if (!w) return;
    waiters.delete(data.id); clearTimeout(w.timer);
    if (data.error) w.reject(new Error(data.error)); else { draw(data); w.resolve(data); }
  };
  worker.onerror = (e) => { say("The cartridge's engine crashed: " + (e.message || "unknown error"), "bad"); running = false; };
}
function stopWorker() { if (worker) worker.terminate(); worker = null; running = false; pending = null; enable(false); $("reset").disabled = !cartBytes; }

function draw(r) {
  latest = r; lastTick = r.tick;
  if (canvas.width !== r.w || canvas.height !== r.h) { canvas.width = r.w; canvas.height = r.h; $("stage").style.aspectRatio = `${r.w}/${r.h}`; }
  ctx.putImageData(new ImageData(new Uint8ClampedArray(r.frame.buffer, r.frame.byteOffset, r.frame.length), r.w, r.h), 0, 0);
  tickText(`· tick ${r.tick}${running ? "" : " · paused"}`);
}

// ---------- main loop ----------
function loop(t) {
  if (!worker) return;
  requestAnimationFrame(loop);
  if (!running) { last = t; return; }
  acc += Math.min(250, t - (last || t)); last = t;
  if (pending || acc < STEP_MS) return;
  const n = Math.min(4, Math.floor(acc / STEP_MS)); acc -= n * STEP_MS;
  // A key tapped and released between two steps still counts once (latched into the first step).
  const inputs = Array(n).fill(input); inputs[0] |= latched; latched = 0;
  pending = call({ op: "step", inputs }).catch((e) => { say(e.message, "bad"); running = false; }).finally(() => { pending = null; });
}
function play() { if (!worker) return; running = true; $("overlay").hidden = true; $("pause").textContent = "Pause"; status(`Playing ${cart.manifest.title}.`); canvas.focus(); }
function pause() { running = false; input = 0; latched = 0; $("pause").textContent = "Resume"; if (cart) status(`${cart.manifest.title} is paused.`); if (latest) draw(latest); }
document.addEventListener("visibilitychange", () => { if (document.hidden && running) pause(); });

// ---------- input ----------
const KEYS = { ArrowUp: 1, KeyW: 1, ArrowDown: 2, KeyS: 2, ArrowLeft: 4, KeyA: 4, ArrowRight: 8, KeyD: 8, Enter: 16, Space: 16 };
addEventListener("keydown", (e) => {
  if (e.target.closest && e.target.closest("input,textarea,select")) return;
  if ((e.code === "Enter" || e.code === "Space") && e.target.closest && e.target.closest("button,a,label,summary,[role=button]")) return;
  if (e.code === "KeyP") { running ? pause() : play(); return; }
  const b = KEYS[e.code]; if (b && cart) { input |= b; if (!e.repeat) latched |= b; e.preventDefault(); if (!running && $("overlay").hidden === false) play(); }
});
addEventListener("keyup", (e) => { const b = KEYS[e.code]; if (b) input &= ~b; });
addEventListener("blur", () => { input = 0; });
for (const btn of document.querySelectorAll(".dpad button")) {
  const bit = Number(btn.dataset.bit);
  const on = (e) => { e.preventDefault(); input |= bit; latched |= bit; btn.classList.add("on"); if (!running && cart) play(); };
  const off = (e) => { e.preventDefault(); input &= ~bit; btn.classList.remove("on"); };
  btn.addEventListener("pointerdown", on); btn.addEventListener("pointerup", off); btn.addEventListener("pointercancel", off); btn.addEventListener("pointerleave", off);
}

// ---------- loading ----------
async function fetchBytes(url) {
  const u = new URL(url, location.href);
  if (u.protocol !== "https:" && u.origin !== location.origin) throw new Error("Cartridges can only be loaded over https.");
  const r = await fetch(u, { credentials: "omit" });
  if (!r.ok) throw new Error(`Couldn't download the cartridge (HTTP ${r.status}).`);
  const tooBig = () => new Error("That cartridge is over 64 MB, which is more than the player takes.");
  if (Number(r.headers.get("content-length") || 0) > MAX_CART) throw tooBig();
  const reader = r.body.getReader(), parts = []; let n = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; n += value.length; if (n > MAX_CART) { reader.cancel(); throw tooBig(); } parts.push(value); }
  const out = new Uint8Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

async function loadCart(bytes, sourceLabel) {
  say("");
  const c = await readCart(bytes);
  cart = c; cartBytes = bytes;
  $("cart-title").textContent = c.manifest.title || "Untitled cartridge";
  document.title = `${c.manifest.title || "Cartridge"} · OmniForge Player`;
  $("m-title").textContent = c.manifest.title || "–";
  $("m-author").textContent = c.manifest.author || "–";
  $("m-version").textContent = c.manifest.version || "–";
  $("m-id").textContent = c.id;
  $("m-help").textContent = c.manifest.help || "";
  $("report").href = `../support/?cart=${c.id.slice(0, 16)}&title=${encodeURIComponent(c.manifest.title || "")}`;
  startWorker();
  const wasm = c.engineBytes.slice();
  await call({ op: "boot", wasm, seed: c.manifest.engine.seed >>> 0 }, [wasm.buffer], BOOT_MS);
  enable(true); $("overlay").hidden = false; running = false;
  requestAnimationFrame(loop);
  status(`${c.manifest.title} loaded from ${sourceLabel}. Click the screen or press a key to play.`);
  await refreshSaves();
}

async function loadState(state, from) {
  if (!cart) throw new Error("Open a cartridge first.");
  const s = state.slice();
  await call({ op: "load", state: s }, [s.buffer]);
  say(`Loaded the save from ${from}. You're at tick ${lastTick}.`, "good");
  pause(); $("overlay").hidden = false;
}

async function openFile(file) {
  if (file.size > MAX_CART) throw new Error("That file is over 64 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const types = readChunks(bytes).map((c) => c.type);
  if (types.includes(CART_CHUNK)) { await loadCart(bytes, file.name); return; }
  if (types.includes(SAVE_CHUNK)) {
    const sv = await readSavePng(bytes);
    if (!cart || sv.cartId !== cart.id) throw new Error(`This save belongs to another cartridge (id ${sv.cartId.slice(0, 12)}…). Open that cartridge first, then the save.`);
    await loadState(sv.state, file.name); return;
  }
  throw new Error("That PNG has no OmniForge cartridge or save inside. Images that went through a site that strips extra data lose it.");
}

$("file").addEventListener("change", async (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) openFile(f).catch((err) => say(err.message, "bad")); });
const stage = $("stage");
stage.addEventListener("dragover", (e) => { e.preventDefault(); stage.classList.add("drag"); });
stage.addEventListener("dragleave", () => stage.classList.remove("drag"));
stage.addEventListener("drop", (e) => { e.preventDefault(); stage.classList.remove("drag"); const f = e.dataTransfer.files[0]; if (f) openFile(f).catch((err) => say(err.message, "bad")); });
$("start").addEventListener("click", play);
$("fullscreen").addEventListener("click", () => { const st = $("stage"); if (document.fullscreenElement) document.exitFullscreen(); else if (st.requestFullscreen) st.requestFullscreen().then(() => canvas.focus()).catch(() => say("This browser won't go full screen here.", "bad")); });
if (!document.fullscreenEnabled) $("fullscreen").hidden = true;
canvas.addEventListener("click", () => { if (!running && cart) play(); });
$("pause").addEventListener("click", () => (running ? pause() : play()));
$("reset").addEventListener("click", async () => { if (!worker && cartBytes) { loadCart(cartBytes, "the restart").catch((e) => say(e.message, "bad")); return; } try { await call({ op: "reset", seed: cart.manifest.engine.seed >>> 0 }); say(""); pause(); $("overlay").hidden = false; } catch (e) { say(e.message, "bad"); } });

// ---------- saves ----------
const DB = "omniforge-player", STORE = "saves";
function db() {
  return new Promise((res, rej) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "id", autoIncrement: true }).createIndex("cart", "cart"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}
async function tx(mode, fn) { const d = await db(); return new Promise((res, rej) => { const t = d.transaction(STORE, mode); const out = fn(t.objectStore(STORE)); t.oncomplete = () => res(out && out.result); t.onerror = () => rej(t.error); }); }

async function snapshot() {
  const r = await call({ op: "state" });
  return { state: r.state, rgba: r.frame, w: r.w, h: r.h, tick: r.tick };
}
async function makeSavePng(snap) {
  return buildSavePng({ cartId: cart.id, cartTitle: cart.manifest.title, tick: snap.tick, state: snap.state, rgba: snap.rgba, width: snap.w, height: snap.h });
}
$("quicksave").addEventListener("click", async () => {
  try {
    const snap = await snapshot(); const png = await makeSavePng(snap);
    await tx("readwrite", (s) => s.add({ cart: cart.id, title: cart.manifest.title, tick: snap.tick, created: Date.now(), state: snap.state, png }));
    let extra = "";
    const a = account();
    if (a && config.accountApi) { try { await putAccountSave(config.accountApi, a.token, { cart: cart.id, title: cart.manifest.title, tick: snap.tick, state: snap.state }); extra = " It's in your account too."; } catch (e) { extra = ` It couldn't reach your account (${e.message}).`; } }
    say(`Saved at tick ${snap.tick}. It's listed under Your saves.${extra}`, "good"); await refreshSaves();
  } catch (e) { say("Couldn't save: " + e.message, "bad"); }
});
function download(bytes, name) { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([bytes], { type: "image/png" })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
const fileName = (tick) => `${(cart.manifest.title || "OmniForge").replace(/[^\w -]+/g, "")} save tick ${tick}.png`;
$("savepng").addEventListener("click", async () => {
  try { const snap = await snapshot(); download(await makeSavePng(snap), fileName(snap.tick)); say("Downloaded the save as a PNG. Open it here later, or send it to a friend who has the same cartridge.", "good"); }
  catch (e) { say("Couldn't make the PNG: " + e.message, "bad"); }
});
function playLink(stateLink) {
  const u = new URL(location.href); u.hash = "s=" + stateLink;
  if (cartSourceUrl && cartSourceUrl !== DEFAULT_CART) u.searchParams.set("cart", cartSourceUrl); else u.searchParams.delete("cart");
  return u.toString();
}
$("savelink").addEventListener("click", async () => {
  try {
    const snap = await snapshot(); const link = playLink(encodeSaveLink(cart.id, snap.state));
    const box = $("linkbox"); box.value = link; box.hidden = false; box.select();
    let copied = false; try { await navigator.clipboard.writeText(link); copied = true; } catch {}
    say(copied ? `Copied a link that opens this game at tick ${snap.tick}.` : "Here's the link to this moment. Copy it from the box below.", "good");
    const x = $("sharex"); x.hidden = false;
    x.href = "https://x.com/intent/post?" + new URLSearchParams({ text: `Pick up my ${cart.manifest.title} game in the OmniForge Player`, url: link });
  } catch (e) { say("Couldn't make the link: " + e.message, "bad"); }
});

function saveRow(label, onLoad, extras) {
  const li = document.createElement("li");
  const info = document.createElement("div");
  const t = document.createElement("div"); t.className = "small"; t.textContent = label;
  const row = document.createElement("div"); row.className = "row";
  const mk = (text, fn) => { const b = document.createElement("button"); b.type = "button"; b.className = "btn"; b.textContent = text; b.onclick = () => fn().catch((e) => say(e.message, "bad")); row.append(b); };
  mk("Load", onLoad); for (const [text, fn] of extras) mk(text, fn);
  info.append(t, row); li.append(info); return li;
}
async function refreshAccountSaves() {
  const a = account(), ul = $("acct-saves"), on = !!(a && config.accountApi && cart);
  $("acct-head").hidden = ul.hidden = !on; $("sync-note").hidden = on; ul.replaceChildren();
  if (!on) return;
  try {
    const rows = (await listAccountSaves(config.accountApi, a.token, cart.id)).sort((x, y) => y.created - x.created);
    if (!rows.length) { const li = document.createElement("li"); li.className = "small muted"; li.textContent = "No saves in your account for this cartridge yet."; ul.append(li); }
    for (const r of rows) ul.append(saveRow(`Tick ${r.tick} · ${new Date(r.created).toLocaleString()}`, () => loadState(r.state, "your account"), [["Delete", async () => { await deleteAccountSave(config.accountApi, a.token, r.id); await refreshAccountSaves(); }]]));
  } catch (e) { const li = document.createElement("li"); li.className = "small muted"; li.textContent = `Couldn't reach your account saves (${e.message}).`; ul.append(li); }
}
async function refreshSaves() {
  refreshAccountSaves();
  blobUrls.forEach((u) => URL.revokeObjectURL(u)); blobUrls = [];
  const ul = $("saves"); ul.replaceChildren();
  let rows = [];
  try { rows = (await tx("readonly", (s) => s.index("cart").getAll(cart.id))) || []; } catch { $("saves-empty").textContent = "This browser won't keep saves (private mode can block it). Use Save as PNG instead."; return; }
  rows.sort((a, b) => b.created - a.created);
  $("saves-empty").hidden = rows.length > 0;
  for (const r of rows) {
    const li = document.createElement("li");
    const img = document.createElement("img"); img.alt = `Save at tick ${r.tick}`; img.src = URL.createObjectURL(new Blob([r.png], { type: "image/png" })); blobUrls.push(img.src);
    const info = document.createElement("div");
    const t = document.createElement("div"); t.className = "small"; t.textContent = `Tick ${r.tick} · ${new Date(r.created).toLocaleString()}`;
    const row = document.createElement("div"); row.className = "row";
    const mk = (label, fn) => { const b = document.createElement("button"); b.type = "button"; b.className = "btn"; b.textContent = label; b.onclick = () => fn().catch((e) => say(e.message, "bad")); row.append(b); };
    mk("Load", () => loadState(r.state, "your saves"));
    mk("PNG", async () => download(r.png, fileName(r.tick)));
    mk("Delete", async () => { await tx("readwrite", (s) => s.delete(r.id)); await refreshSaves(); });
    info.append(t, row); li.append(img, info); ul.append(li);
  }
}

// ---------- start ----------
let cartSourceUrl = DEFAULT_CART;
(async () => {
  const params = new URLSearchParams(location.search);
  cartSourceUrl = params.get("cart") || DEFAULT_CART;
  try {
    await loadCart(await fetchBytes(cartSourceUrl), cartSourceUrl === DEFAULT_CART ? "the demo shelf" : new URL(cartSourceUrl, location.href).host);
    const m = location.hash.match(/^#s=([A-Za-z0-9_-]+)$/);
    if (m) {
      let link; try { link = decodeSaveLink(m[1]); } catch (err) { say(err.message, "bad"); return; }
      if (link.cartId !== cart.id) say("That save link is for a different cartridge, so it wasn't loaded.", "bad");
      else await loadState(link.state, "the link");
    }
  } catch (e) { say(e.message, "bad"); status("No cartridge loaded. Use Open PNG… to pick one."); }
})();
addEventListener("hashchange", () => {
  const m = location.hash.match(/^#s=([A-Za-z0-9_-]+)$/); if (!m || !cart) return;
  try { const link = decodeSaveLink(m[1]); if (link.cartId !== cart.id) say("That save link is for a different cartridge, so it wasn't loaded.", "bad"); else loadState(link.state, "the link").catch((e) => say(e.message, "bad")); }
  catch (e) { say(e.message, "bad"); }
});
onAccount(() => { if (cart) refreshAccountSaves(); });
