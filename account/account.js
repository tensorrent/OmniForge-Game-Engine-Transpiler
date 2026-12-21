import { mountChrome, onAccount, account, config, renderSignIn, signOut, api } from "../app/site.js";
import { encodeSaveLink } from "../play/lib/cart.js";

mountChrome("account");
const $ = (id) => document.getElementById(id);
const h = (tag, attrs = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) { if (k === "text") e.textContent = v; else if (k === "class") e.className = v; else e.setAttribute(k, v); } e.append(...kids); return e; };
const say = (t, k = "") => { const m = $("msg"); m.textContent = t; m.className = "notice " + k; m.hidden = !t; };
const when = (ms) => new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const empty = (title, text) => h("div", { class: "empty" }, h("strong", { text: title }), text);

// ---------- saves in this browser (no account needed) ----------
function localSaves() {
  return new Promise((resolve) => {
    let r; try { r = indexedDB.open("omniforge-player", 1); } catch { resolve(null); return; }
    r.onupgradeneeded = () => r.result.createObjectStore("saves", { keyPath: "id", autoIncrement: true }).createIndex("cart", "cart");
    r.onerror = () => resolve(null);
    r.onsuccess = () => { try { const g = r.result.transaction("saves").objectStore("saves").getAll(); g.onsuccess = () => resolve(g.result || []); g.onerror = () => resolve(null); } catch { resolve(null); } };
  });
}
function saveList(rows, openLabel, extra) {
  const ul = h("ul", { class: "list" });
  for (const r of rows) {
    const left = h("div", {}, h("div", { text: `${r.title || "Cartridge"} · tick ${r.tick}` }), h("div", { class: "small muted", text: when(r.created) }));
    const right = h("div", { class: "row" });
    if (r.link) right.append(h("a", { class: "btn", href: r.link, text: openLabel }));
    if (extra) right.append(...extra(r));
    ul.append(h("li", {}, left, right));
  }
  return ul;
}
async function renderLocal() {
  const box = $("local-saves"), rows = await localSaves();
  if (rows === null) { box.replaceChildren(empty("This browser won't keep saves", "Private browsing can block storage. Use Save as PNG in the player instead.")); return; }
  if (!rows.length) { box.replaceChildren(empty("No saves yet", h("span", {}, "Play something in the ", h("a", { href: "../play/", text: "player" }), " and press Save."))); return; }
  rows.sort((a, b) => b.created - a.created);
  for (const r of rows) r.link = `../play/#s=${encodeSaveLink(r.cart, new Uint8Array(r.state))}`;
  box.replaceChildren(h("p", { class: "small muted", text: `${rows.length} save${rows.length === 1 ? "" : "s"} on this device. Clearing this site's data removes them.` }), saveList(rows.slice(0, 50), "Play"));
}

// ---------- profile ----------
function benefits() {
  return h("ul", { class: "small muted" }, h("li", { text: "Keep your saves when you switch devices." }), h("li", { text: "Pick a handle and a short bio, public only if you want." }), h("li", { text: "Track your conversion waitlist place and support tickets." }));
}
async function renderProfile() {
  const box = $("profile"), a = account();
  $("danger").hidden = true; $("acct-box").hidden = true;
  if (!a) {
    if (!config.googleClientId) {
      box.replaceChildren(h("p", { text: "Accounts open soon. Until then, everything you save stays in this browser, and the player works without signing in." }), benefits());
      $("lede").textContent = "Accounts open soon. Your saves on this device are below.";
      return;
    }
    const holder = h("div", { id: "gsi-big" });
    box.replaceChildren(h("p", { text: "Sign in with Google to keep your saves across devices. OmniForge never sees or stores a password." }), holder, benefits());
    renderSignIn(holder);
    return;
  }
  const head = h("div", { class: "row" });
  if (/^https:\/\/[a-z0-9.-]+\.googleusercontent\.com\//.test(a.picture || "")) head.append(h("img", { src: a.picture, alt: "", referrerpolicy: "no-referrer", style: "width:48px;height:48px;border-radius:50%" }));
  head.append(h("div", {}, h("div", { text: a.name || "" }), h("div", { class: "small muted", text: a.email || "" })));
  const out = h("button", { class: "btn", type: "button", text: "Sign out" }); out.onclick = signOut;
  if (!config.accountApi) {
    box.replaceChildren(head, h("p", { class: "small muted", text: "You're signed in with Google. Profiles and account saves turn on when the OmniForge server is connected." }), h("div", { class: "row" }, out));
    return;
  }
  box.replaceChildren(h("div", { class: "skeleton", style: "height:120px" }));
  let me;
  try { me = await api("/me"); } catch (e) { box.replaceChildren(head, h("p", { class: "notice bad", text: e.message }), h("div", { class: "row" }, out)); return; }
  const form = h("form", { class: "of-form", novalidate: "" });
  const field = (label, input) => h("label", {}, label, input);
  const dn = h("input", { name: "display_name", maxlength: "60", autocomplete: "nickname" }); dn.value = me.display_name || "";
  const hd = h("input", { name: "handle", maxlength: "24", pattern: "[a-z0-9_-]{3,24}", autocapitalize: "none", spellcheck: "false" }); hd.value = me.handle || "";
  const bio = h("textarea", { name: "bio", maxlength: "280", rows: "3" }); bio.value = me.bio || "";
  const pub = h("input", { type: "checkbox", id: "pub" }); pub.checked = !!me.public;
  const save = h("button", { class: "btn primary", type: "submit", text: "Save profile" });
  form.append(field("Display name", dn), field(h("span", {}, "Handle ", h("span", { class: "small muted", text: "(3 to 24 lowercase letters, numbers, - or _)" })), hd), field("Bio", bio),
    h("div", { class: "check" }, pub, h("label", { for: "pub", text: "Show my display name, handle and bio on a public profile" })),
    h("div", { class: "row" }, save, out, h("span", { class: "pill", text: `Member since ${new Date(me.created).toLocaleDateString()}` })));
  form.onsubmit = async (e) => {
    e.preventDefault(); save.disabled = true; save.textContent = "Saving…";
    try { me = await api("/me", { method: "PATCH", body: { display_name: dn.value, handle: hd.value || null, bio: bio.value, public: pub.checked } }); say("Profile saved.", "good"); }
    catch (err) { say(err.message, "bad"); }
    finally { save.disabled = false; save.textContent = "Save profile"; }
  };
  box.replaceChildren(head, form);
  $("danger").hidden = false;
  renderAccountSaves();
}
async function renderAccountSaves() {
  const box = $("acct-saves"); $("acct-box").hidden = false;
  box.replaceChildren(h("div", { class: "skeleton", style: "height:60px" }));
  try {
    const rows = await api("/saves");
    if (!rows.length) { box.replaceChildren(empty("Nothing in your account yet", "Saves you make in the player while signed in show up here on every device.")); return; }
    for (const r of rows) { const st = Uint8Array.from(atob(r.state), (c) => c.charCodeAt(0)); r.link = `../play/#s=${encodeSaveLink(r.cart, st)}`; }
    box.replaceChildren(saveList(rows, "Play", (r) => { const b = h("button", { class: "btn", type: "button", text: "Delete" }); b.onclick = async () => { b.disabled = true; try { await api(`/saves/${r.id}`, { method: "DELETE" }); renderAccountSaves(); } catch (e) { say(e.message, "bad"); b.disabled = false; } }; return [b]; }));
  } catch (e) { box.replaceChildren(h("p", { class: "notice bad", text: e.message })); }
}

// ---------- delete account (in-page confirmation, no pop-up) ----------
$("del1").onclick = () => { $("del-confirm").hidden = false; $("del-word").focus(); };
$("del-word").oninput = (e) => { $("del2").disabled = e.target.value.trim() !== "DELETE"; };
$("del2").onclick = async () => {
  $("del2").disabled = true;
  try { await api("/me", { method: "DELETE" }); signOut(); say("Your account and its saves are deleted.", "good"); }
  catch (e) { say(e.message, "bad"); $("del2").disabled = false; }
};

onAccount(() => { renderProfile(); });
renderLocal();
