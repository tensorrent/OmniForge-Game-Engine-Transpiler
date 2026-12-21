import { mountChrome, onAccount, send, makeRef, config, showMailFallback } from "../app/site.js";
mountChrome("convert");
const f = document.getElementById("waitlist"), out = document.getElementById("out");
document.getElementById("how").textContent = config.waitlistEndpoint ? "" : "This opens your email app with your details filled in.";
onAccount((a) => { if (a) { if (!f.elements.name.value) f.elements.name.value = a.name || ""; if (!f.email.value) f.email.value = a.email || ""; } });
const show = (t, k) => { out.textContent = t; out.className = "notice " + k; out.hidden = false; };
f.addEventListener("submit", async (e) => {
  e.preventDefault();
  const v = Object.fromEntries(new FormData(f));
  if (!v.name.trim() || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.email)) return show("Please add your name and a valid email.", "bad");
  if (!f.consent.checked) return show("Please tick the box so we can email you about your place.", "bad");
  const ref = makeRef("WL");
  try {
    const r = await send("waitlist", `OmniForge conversion waitlist ${ref}`, { Reference: ref, Name: v.name, Email: v.email, Studio: v.studio || "-", Engine: v.engine || "-", About: v.about || "-", Consent: "yes" });
    if (r.sent) { show(`You're on the list. Your reference is ${ref}.`, "good"); f.reset(); }
    else { location.href = r.mailto; showMailFallback(document.getElementById("fallback"), r); show(`Your email app should open with the details filled in. Send that email to join. Reference ${ref}.`, ""); }
  } catch (err) { show(err.message, "bad"); }
});
