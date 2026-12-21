// Account saves on the OmniForge server (server stage). The player uses these only when
// config.accountApi is set and the visitor is signed in with Google; the server checks the token.
const b64 = (u8) => { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
function base(api) { const u = String(api || "").replace(/\/+$/, ""); if (!/^https:\/\//.test(u) && !/^http:\/\/127\.0\.0\.1[:/]/.test(u)) throw new Error("The account server address isn't https."); return u; }
async function req(api, token, method, path, body) {
  const r = await fetch(base(api) + path, { method, headers: { authorization: "Bearer " + token, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined, credentials: "omit" });
  if (r.status === 401) throw new Error("please sign in again");
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.status === 204 ? null : r.json();
}
export async function listAccountSaves(api, token, cartId) {
  const rows = await req(api, token, "GET", `/saves?cart=${encodeURIComponent(cartId)}`);
  return rows.map((r) => ({ ...r, state: unb64(r.state) }));
}
export async function putAccountSave(api, token, { cart, title = "", tick, state }) { return req(api, token, "PUT", "/saves", { cart, title, tick, state: b64(state) }); }
export async function deleteAccountSave(api, token, id) { return req(api, token, "DELETE", `/saves/${encodeURIComponent(id)}`); }
