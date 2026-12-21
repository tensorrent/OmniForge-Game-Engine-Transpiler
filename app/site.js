// Shared header, sign-in and form sending for the OmniForge player site.
// Static stage (GitHub Pages): no server. Sign-in appears only when config.googleClientId is set,
// and forms either post to a configured endpoint or open an email to the contact address.
const CFG = Object.assign({ googleClientId: "", waitlistEndpoint: "", ticketEndpoint: "", accountApi: "", contactEmail: "info@koba42.com" }, window.OMNIFORGE_CONFIG || {});
const ACCOUNT_KEY = "omniforge_account_v1";
const listeners = new Set();
export const config = CFG;

export function account() {
  try { const a = JSON.parse(sessionStorage.getItem(ACCOUNT_KEY) || "null"); if (a && a.exp * 1000 > Date.now()) return a; } catch {}
  return null;
}
export function onAccount(cb) { listeners.add(cb); cb(account()); }
function setAccount(a) { if (a) sessionStorage.setItem(ACCOUNT_KEY, JSON.stringify(a)); else sessionStorage.removeItem(ACCOUNT_KEY); renderAccount(); listeners.forEach((cb) => cb(account())); }

function decodeJwt(t) {
  const p = t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
  return JSON.parse(decodeURIComponent(escape(atob(p))));
}

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k === "class") e.className = v; else if (k === "text") e.textContent = v; else e.setAttribute(k, v); }
  for (const k of kids) e.append(k);
  return e;
}

function renderAccount() {
  const slot = document.querySelector(".of-account"); if (!slot) return;
  slot.replaceChildren();
  const a = account();
  if (a) {
    const base = document.documentElement.dataset.base || "../";
    const link = el("a", { class: "of-me", href: base + "account/", "aria-label": `Your account, ${a.name || a.email}` });
    if (a.picture && /^https:\/\/[a-z0-9.-]+\.googleusercontent\.com\//.test(a.picture)) link.append(el("img", { src: a.picture, alt: "", referrerpolicy: "no-referrer" }));
    link.append(el("span", { text: a.name || a.email }));
    slot.append(link);
  } else if (CFG.googleClientId) {
    const holder = el("div", { id: "of-gsi" }); slot.append(holder);
    loadGsi().then(() => {
      window.google.accounts.id.initialize({ client_id: CFG.googleClientId, callback: (r) => {
        const c = decodeJwt(r.credential);
        // Display only at this stage. The server stage checks this token before trusting it.
        setAccount({ sub: c.sub, email: c.email, name: c.name, picture: c.picture, exp: c.exp, token: r.credential });
      }, ux_mode: "popup", auto_select: false });
      window.google.accounts.id.renderButton(holder, { theme: "filled_black", size: "medium", shape: "pill", text: "signin_with" });
    }).catch(() => { holder.textContent = "Sign-in couldn't load."; });
  }
}
let gsiPromise = null;
function loadGsi() {
  if (!gsiPromise) gsiPromise = new Promise((res, rej) => { const s = el("script", { src: "https://accounts.google.com/gsi/client", async: "" }); s.onload = res; s.onerror = rej; document.head.append(s); });
  return gsiPromise;
}

export function mountChrome(current) {
  const base = document.documentElement.dataset.base || "../";
  // The page ships an empty <header class="of-top"> so the layout doesn't jump when this fills it.
  let top = document.querySelector("header.of-top");
  if (top && top.querySelector(".of-nav")) { renderAccount(); fillFooter(base); return; }
  if (!top) { top = el("header", { class: "of-top" }); document.body.prepend(top); }
  top.replaceChildren(
    el("a", { class: "of-brand", href: base, text: "" }, "OMNI", el("span", { text: "FORGE" })),
    el("nav", { class: "of-nav", "aria-label": "Site" }),
    el("div", { class: "of-account" }));
  const nav = top.querySelector(".of-nav");
  const skip = el("a", { class: "of-skip", href: "#main", text: "Skip to content" });
  for (const [key, label, href] of [["play", "Play", "play/"], ["convert", "Convert a game", "convert/"], ["account", "Account", "account/"], ["support", "Support", "support/"], ["home", "Transpiler", ""]]) {
    const a = el("a", { href: base + href, text: label }); if (key === current) a.setAttribute("aria-current", "page"); nav.append(a);
  }
  document.body.prepend(skip);
  const main = document.querySelector("main"); if (main && !main.id) main.id = "main";
  fillFooter(base);
  renderAccount();
}
function fillFooter(base) {
  const foot = el("footer", { class: "of-foot" });
  foot.append("OmniForge is a TensorRent project; TensorRent is a research division of KOBA42. ",
    el("a", { href: base + "privacy.html", text: "Privacy" }), " · ", el("a", { href: base + "LICENSE.txt", text: "Licence" }), " · ",
    el("a", { href: "mailto:" + CFG.contactEmail, text: CFG.contactEmail }));
  const old = document.querySelector("footer.of-foot"); if (old) old.replaceWith(foot); else document.body.append(foot);
}

export function signOut() { try { window.google?.accounts?.id?.disableAutoSelect(); } catch {} setAccount(null); }
export function renderSignIn(holder) {
  if (!CFG.googleClientId) return false;
  loadGsi().then(() => {
    window.google.accounts.id.initialize({ client_id: CFG.googleClientId, callback: (r) => { const c = decodeJwt(r.credential); setAccount({ sub: c.sub, email: c.email, name: c.name, picture: c.picture, exp: c.exp, token: r.credential }); }, ux_mode: "popup", auto_select: false });
    window.google.accounts.id.renderButton(holder, { theme: "filled_black", size: "large", shape: "pill", text: "continue_with" });
  }).catch(() => { holder.textContent = "Google sign-in couldn't load. Check your connection or ad blocker, then reload."; });
  return true;
}
// Calls the account server with the visitor's Google token. Throws with a readable message.
export async function api(path, { method = "GET", body } = {}) {
  const a = account(); if (!a) throw new Error("Please sign in again.");
  const b = String(CFG.accountApi || "").replace(/\/+$/, "");
  if (!/^https:\/\//.test(b)) throw new Error("The account server isn't connected yet.");
  const r = await fetch(b + path, { method, credentials: "omit", headers: { authorization: "Bearer " + a.token, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 401) { setAccount(null); throw new Error("Your sign-in ran out. Please sign in again."); }
  const data = r.status === 204 ? null : await r.json().catch(() => null);
  if (!r.ok) throw new Error((data && data.error) || `The account server answered ${r.status}.`);
  return data;
}

export function makeRef(prefix) {
  const d = new Date(), r = crypto.getRandomValues(new Uint8Array(3));
  return `${prefix}-${d.toISOString().slice(0, 10).replace(/-/g, "")}-${[...r].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

// kind: "waitlist" | "ticket". Returns {sent:true} when posted to a server, or {mailto} when the
// visitor's email app has to send it (static stage).
export async function send(kind, subject, fields) {
  const endpoint = kind === "waitlist" ? CFG.waitlistEndpoint : CFG.ticketEndpoint;
  if (endpoint) {
    if (!/^https:\/\//.test(endpoint)) throw new Error("The form's server address isn't https.");
    const a = account();
    const r = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json", ...(a ? { authorization: "Bearer " + a.token } : {}) }, body: JSON.stringify({ kind, subject, fields }) });
    if (!r.ok) throw new Error(`The server didn't accept it (HTTP ${r.status}).`);
    return { sent: true, reply: await r.json().catch(() => ({})) };
  }
  const body = Object.entries(fields).map(([k, v]) => `${k}: ${v}`).join("\n");
  return { mailto: `mailto:${CFG.contactEmail.replace(/[^\w.+@-]/g, "")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`, to: CFG.contactEmail, subject, text: body };
}

// Static stage: after opening the visitor's email app, show the same details to copy, in case no
// email app opens (common on shared or work computers).
export function showMailFallback(container, r) {
  container.replaceChildren();
  const p = el("p", { class: "small", text: `If no email app opened, send these details to ${r.to} with the subject "${r.subject}".` });
  const box = el("textarea", { class: "mono", readonly: "", rows: "6", "aria-label": "Details to send" }); box.value = r.text;
  const btn = el("button", { class: "btn", type: "button", text: "Copy details" });
  btn.onclick = async () => { try { await navigator.clipboard.writeText(`To: ${r.to}\nSubject: ${r.subject}\n\n${r.text}`); btn.textContent = "Copied"; } catch { box.select(); } };
  container.append(p, box, el("div", { class: "row" }, btn, el("a", { class: "btn", href: r.mailto, text: "Open email again" })));
  container.hidden = false;
}
