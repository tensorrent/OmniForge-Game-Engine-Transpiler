import { mountChrome, onAccount, send, makeRef, config, showMailFallback } from "../app/site.js";
mountChrome("support");
const f = document.getElementById("ticket"), out = document.getElementById("out");
document.getElementById("how").textContent = config.ticketEndpoint ? "" : "This opens your email app with the ticket filled in.";
const q = new URLSearchParams(location.search);
if (q.get("cart")) { f.cart.value = `${(q.get("title") || "").slice(0, 60)} (${q.get("cart").replace(/[^0-9a-f]/gi, "").slice(0, 16)})`.trim(); if (!f.topic.value) f.topic.selectedIndex = 1; }
onAccount((a) => { if (a && !f.email.value) f.email.value = a.email || ""; });
const show = (t, k) => { out.textContent = t; out.className = "notice " + k; out.hidden = false; };
f.addEventListener("submit", async (e) => {
  e.preventDefault();
  const v = Object.fromEntries(new FormData(f));
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.email)) return show("Please add a valid email for the reply.", "bad");
  if (!v.topic || !v.details.trim()) return show("Please pick a topic and tell us what happened.", "bad");
  const ref = makeRef("OF");
  try {
    const r = await send("ticket", `[${ref}] ${v.topic}`, { Ticket: ref, Email: v.email, Topic: v.topic, Cartridge: v.cart || "-", Details: v.details, Browser: navigator.userAgent });
    if (r.sent) { show(`Ticket ${ref} is open. We'll reply to ${v.email}.`, "good"); f.reset(); }
    else { location.href = r.mailto; showMailFallback(document.getElementById("fallback"), r); show(`Your email app should open with ticket ${ref} filled in. Send that email to open the ticket.`, ""); }
  } catch (err) { show(err.message, "bad"); }
});
