/**
 * The customer's quote page and built-in signing: pick an option, read the terms, agree to sign electronically, type a name,
 * draw (or type) a signature, enter the 6-digit code, sign. Then: locked PDF + certificate, deposit page, job created,
 * the season's visits proposed on the schedule.
 */
import type { Hono } from "hono";
import type { AppEnv } from "../lib/env";
import { html, jsonScript } from "../ui/html";
import { customerPage, plainPage, w, statusPill, type C } from "../ui/layout";
import { all, audit, first, run, val } from "../lib/db";
import { customerFromToken, customerToken } from "../lib/links";
import { loadQuote, scheduleText, recurringLabel, type LoadedQuote } from "../lib/quotes";
import { fmt, depositCents, lineCents } from "../lib/money";
import { CONSENT_TEXT, buildSignedPdf, contentHash, type SignedContent } from "../lib/sign";
import { sha256Hex, sixDigits, safeEqual } from "../lib/crypto";
import { queueMessage } from "../lib/messages";
import { createInvoice, firstName, approveAndSend } from "../lib/invoicing";
import { presetByCode, addDays, seattleToday, weekday } from "../lib/plans";
import { schedulePlanVisits } from "../lib/visits";
import { dayMinutes } from "../lib/settings";
import { niceDate, on, base, x } from "./core";

const priceShow = (cents: number) => (cents < 100 && cents % 1 !== 0 ? `$${(cents / 100).toFixed(4).replace(/0+$/, "")}` : fmt(cents));

async function custAndQuote(c: C) {
  const cust = await customerFromToken(c.env.DB, c.req.param("token") ?? "");
  if (!cust) return null;
  const s = c.get("settings");
  const q = await loadQuote(c.env.DB, Number(c.req.param("id")), s.business.crewHourCents, s.business.taxFallbackPct);
  if (!q || q.customer_id !== cust.id) return null;
  return { cust, q };
}
const notFound = (c: C) => { c.status(404); return plainPage(c, "Link not found", html`<div class="card"><h1>This link doesn't work</h1><p>It may have been replaced. Ask ${c.get("settings").brand.name} for a new one.</p></div>`); };

export function signingRoutes(app: Hono<AppEnv>) {
  app.get("/c/:token/quote/:id", async (c) => {
    const r = await custAndQuote(c);
    if (!r) return notFound(c);
    const { q } = r;
    const t = c.req.param("token");
    const inPerson = c.req.query("inperson") === "1" && c.get("owner");
    if (q.status === "sent" && !c.get("owner")) {
      await run(c.env.DB, "UPDATE quotes SET status = 'opened', opened_at = datetime('now') WHERE id = ?", q.id);
      await audit(c.env.DB, "quote_opened", { customerId: q.customer_id, entity: "quote", entityId: q.id, who: "customer" });
    }
    if (q.status === "signed") {
      const docs = await all<any>(c.env.DB, "SELECT * FROM documents WHERE quote_id = ?", q.id);
      return customerPage(c, q.title, html`<h1>${q.title}</h1><div class="flash">✓ Signed${q.signed_at ? ` on ${niceDate(q.signed_at.slice(0, 10))}` : ""}. Thank you!</div>${docs.map((d) => html`<p><a class="btn" href="/c/${t}/doc/${d.id}">📄 ${d.name}</a></p>`)}<p><a href="/c/${t}">← Back to your page</a></p>`);
    }
    if (q.status === "declined" || q.status === "expired") return customerPage(c, q.title, html`<h1>${q.title}</h1><div class="warn">This quote is ${q.status}. Contact ${c.get("settings").brand.name} at ${c.get("settings").brand.phone} for a fresh one.</div>`);
    const secondary = c.req.query("s") ? await first<any>(c.env.DB, "SELECT * FROM signatures WHERE link_token = ? AND quote_id = ?", c.req.query("s"), q.id) : null;
    const lockedOption = await val<number | null>(c.env.DB, "SELECT option_id FROM signatures WHERE quote_id = ? AND status = 'signed' LIMIT 1", q.id);
    const options = q.options.filter((o: any) => o.lines.length && (!lockedOption || o.id === lockedOption));
    return customerPage(c, q.title, html`${inPerson ? html`<div class="warn">In-person signing on this device. Hand the phone to ${q.customer_name}.</div>` : ""}
<h1>${q.title}</h1><p class="muted">For ${q.customer_name} · ${q.address}</p>${q.notes ? html`<p>${q.notes}</p>` : ""}
${lockedOption ? html`<p class="flash">Another signer already chose this option. Please review and sign.</p>` : html`<p>Pick the option you like:</p>`}
<form method="get" action="/c/${t}/quote/${q.id}/sign"><input type="hidden" name="inperson" value="${inPerson ? "1" : ""}">${c.req.query("s") ? html`<input type="hidden" name="s" value="${c.req.query("s")}">` : ""}
<div class="options">${options.map((o: any, i: number) => html`<label class="option ${o.tier === "better" ? "best" : ""}" style="display:block;cursor:pointer;margin:0">
<div class="spread"><span class="tier">${o.tier === "better" ? "★ Most popular" : o.tier}</span><input type="radio" name="o" value="${o.id}" ${(lockedOption ? o.id === lockedOption : o.tier === "better" || (i === 0 && options.length === 1)) ? "checked" : ""} required aria-label="Choose ${o.name}"></div>
<h2 class="mt0" style="margin-bottom:.3rem">${o.name}</h2>
${o.sum.perVisitCents ? html`<div class="price">${fmt(o.sum.perVisitCents)}<small style="font-size:.9rem" class="muted"> per visit + tax</small></div>` : ""}
${o.sum.oneTimeCents ? html`<div class="${o.sum.perVisitCents ? "" : "price"}">${fmt(o.sum.oneTimeCents)}<small class="muted"> one time + tax</small></div>` : ""}
<ul style="padding-left:1.1rem;margin:.6rem 0">${o.lines.map((l: any) => html`<li>${l.name}${l.recurring ? html` <small class="muted">(${recurringLabel(l.recurring).toLowerCase()})</small>` : ""}</li>`)}</ul>
${o.sum.perVisitCents ? html`<small class="muted">About ${fmt(o.sum.seasonCents + o.sum.seasonTaxCents, { whole: true })} for the season with tax</small>` : ""}
${q.deposit_pct && o.sum.oneTimeCents ? html`<br><small>Deposit at signing: ${fmt(depositCents(o.sum.oneTimeCents, q.deposit_pct))}</small>` : ""}</label>`)}</div>
<p><button class="btn primary big">Continue to sign</button></p></form>
${secondary ? "" : html`<p class="muted" style="text-align:center">Questions? Call or text ${c.get("settings").brand.phone}.</p>`}`);
  });

  app.get("/c/:token/quote/:id/sign", async (c) => {
    const r = await custAndQuote(c);
    if (!r) return notFound(c);
    const { q } = r;
    const t = c.req.param("token");
    if (q.status === "signed") return c.redirect(`/c/${t}/quote/${q.id}`);
    const o = q.options.find((x: any) => x.id === Number(c.req.query("o")));
    if (!o) return c.redirect(`/c/${t}/quote/${q.id}`);
    const signer = await pickSigner(c, q, c.req.query("s"));
    if (!signer) return c.redirect(`/c/${t}/quote/${q.id}?err=` + encodeURIComponent("Ask the business to send your signing link."));
    if (signer.status === "signed") return c.redirect(`/c/${t}/quote/${q.id}?ok=` + encodeURIComponent("You've already signed. Waiting for the other signer."));
    const terms = await first<any>(c.env.DB, "SELECT * FROM contract_terms WHERE id = ?", q.terms_version_id) ?? await first<any>(c.env.DB, "SELECT * FROM contract_terms ORDER BY id DESC LIMIT 1");
    const inPerson = c.req.query("inperson") === "1" && c.get("owner");
    const dep = depositCents(o.sum.oneTimeCents, q.deposit_pct);
    return customerPage(c, "Sign", html`<p><a href="/c/${t}/quote/${q.id}${inPerson ? "?inperson=1" : ""}">← Change option</a></p><h1>Sign: ${o.name}</h1>
<div class="card"><table>${o.lines.map((l: any) => html`<tr><td>${l.name}<br><small class="muted">${l.qty.toLocaleString()} ${l.unit.replace("per ", "")} × ${priceShow(l.price_cents)} · ${recurringLabel(l.recurring)}</small></td><td class="num">${fmt(lineCents(l.qty, l.price_cents))}</td></tr>`)}</table>
<dl class="kv" style="margin-top:.6rem">${o.sum.perVisitCents ? html`<dt>Per visit</dt><dd>${fmt(o.sum.perVisitCents)} + ${q.taxRate}% WA sales tax</dd>` : ""}${o.sum.oneTimeCents ? html`<dt>One-time work</dt><dd>${fmt(o.sum.oneTimeCents)} + ${fmt(o.sum.oneTimeTaxCents)} tax</dd>` : ""}${dep ? html`<dt>Deposit today</dt><dd>${fmt(dep)}</dd>` : ""}</dl>
${scheduleText(o.lines).length ? html`<p class="muted" style="font-size:.88rem">${scheduleText(o.lines).join(". ")}</p>` : ""}</div>
<h2>Terms</h2><div class="terms" tabindex="0">${terms?.text ?? ""}</div><p class="muted" style="font-size:.8rem">Terms version ${String(terms?.sha256 ?? "").slice(0, 12)}</p>
<form method="post" action="/c/${t}/quote/${q.id}/sign" id="signForm" class="card">
<input type="hidden" name="o" value="${o.id}"><input type="hidden" name="s" value="${signer.link_token}"><input type="hidden" name="inperson" value="${inPerson ? "1" : ""}"><input type="hidden" name="sig" id="sigData">
<label class="check" style="align-items:flex-start"><input type="checkbox" name="consent" value="1" required style="margin-top:.3rem"> <span>${CONSENT_TEXT}</span></label>
<label for="tn">Type your full name</label><input id="tn" name="typed_name" required autocomplete="name" value="${signer.signer_name ?? ""}">
<label>Sign here</label><canvas id="pad" class="sig-pad" aria-label="Signature pad: draw your signature"></canvas>
<div class="row" style="margin-top:.3rem"><button type="button" class="btn small" id="clearPad">Clear</button><small class="muted">No mouse? Your typed name works as your signature too.</small></div>
<label>Confirm it's you</label><p class="muted mt0" style="font-size:.88rem">We'll send a 6-digit code to ${maskTo(signer)}.</p>
<div id="codeArea"><button type="button" class="btn" id="sendCode">Send my code</button></div>
<label for="code">6-digit code</label><input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required>
<p><button class="btn primary big" id="signBtn">✍️ Sign${dep ? " and pay deposit" : ""}</button></p></form>`,
      { scripts: html`<script>(function(){var P=${jsonScript({ codeUrl: `/c/${t}/quote/${q.id}/code` })};
var cv=document.getElementById('pad'),ctx=cv.getContext('2d'),drawing=false,drew=false;function size(){var r=cv.getBoundingClientRect();cv.width=r.width*2;cv.height=r.height*2;ctx.scale(2,2);ctx.lineWidth=2.4;ctx.lineCap='round';ctx.strokeStyle='#1d2521'}size();
function pos(e){var r=cv.getBoundingClientRect();return[e.clientX-r.left,e.clientY-r.top]}
cv.addEventListener('pointerdown',function(e){drawing=true;drew=true;var p=pos(e);ctx.beginPath();ctx.moveTo(p[0],p[1]);cv.setPointerCapture(e.pointerId)});
cv.addEventListener('pointermove',function(e){if(!drawing)return;var p=pos(e);ctx.lineTo(p[0],p[1]);ctx.stroke()});cv.addEventListener('pointerup',function(){drawing=false});cv.style.touchAction='none';
document.getElementById('clearPad').onclick=function(){ctx.clearRect(0,0,cv.width,cv.height);drew=false};
document.getElementById('signForm').addEventListener('submit',function(){document.getElementById('sigData').value=drew?cv.toDataURL('image/png'):''});
document.getElementById('sendCode').onclick=function(){var b=this;b.disabled=true;fetch(P.codeUrl,{method:'POST',body:new URLSearchParams({s:document.querySelector('[name=s]').value}),credentials:'same-origin'}).then(function(r){return r.json()}).then(function(j){
var a=document.getElementById('codeArea');a.innerHTML=j.demoCode?'<p class="muted mt0">Demo mode shows your code here instead of sending it:</p><div class="code-box">'+j.demoCode+'</div>':'<p class="flash mb0">Code sent. It works for 15 minutes.</p>';if(j.demoCode)document.getElementById('code').value=j.demoCode}).catch(function(){b.disabled=false})};})();</script>` });
  });

  app.post("/c/:token/quote/:id/code", async (c) => {
    const r = await custAndQuote(c);
    if (!r) return c.json({ ok: false }, 404);
    const f = await c.req.parseBody();
    const sg = await pickSigner(c, r.q, String(f.s ?? ""));
    if (!sg) return c.json({ ok: false }, 400);
    const code = sixDigits();
    await run(c.env.DB, "UPDATE signatures SET code_hash = ?, code_sent_at = datetime('now') WHERE id = ?", await sha256Hex(`${sg.id}:${code}`), sg.id);
    await queueMessage(x(c), { customerId: r.q.customer_id, template: "sign_code", channel: sg.signer_phone ? "sms" : "email", to: sg.signer_phone ?? sg.signer_email, vars: { code } });
    await audit(c.env.DB, "signing_code_sent", { customerId: r.q.customer_id, entity: "quote", entityId: r.q.id, who: "customer", detail: sg.signer_name });
    return c.json({ ok: true, demoCode: c.get("demo") ? code : null });
  });

  app.post("/c/:token/quote/:id/sign", async (c) => {
    const r = await custAndQuote(c);
    if (!r) return notFound(c);
    const { q, cust } = r;
    const t = c.req.param("token");
    const f = await c.req.parseBody();
    const back = (msg: string) => c.redirect(`/c/${t}/quote/${q.id}/sign?o=${f.o}&s=${encodeURIComponent(String(f.s ?? ""))}${f.inperson === "1" ? "&inperson=1" : ""}&err=${encodeURIComponent(msg)}`);
    if (q.status === "signed") return c.redirect(`/c/${t}/quote/${q.id}`);
    const sg = await pickSigner(c, q, String(f.s ?? ""));
    const o = q.options.find((x: any) => x.id === Number(f.o));
    if (!sg || !o) return back("Something was missing. Please try again.");
    if (f.consent !== "1") return back("Please tick the box agreeing to sign electronically.");
    const typed = String(f.typed_name ?? "").trim();
    if (typed.length < 2) return back("Please type your full name.");
    const code = String(f.code ?? "").trim();
    const fresh = sg.code_sent_at && Date.now() - Date.parse(sg.code_sent_at.replace(" ", "T") + "Z") < 15 * 60_000;
    if (!sg.code_hash || !fresh || !safeEqual(await sha256Hex(`${sg.id}:${code}`), sg.code_hash)) return back("That code didn't match or has expired. Tap Send my code again.");
    const lockedOption = await val<number | null>(c.env.DB, "SELECT option_id FROM signatures WHERE quote_id = ? AND status = 'signed' LIMIT 1", q.id);
    if (lockedOption && lockedOption !== o.id) return back("The other signer chose a different option. Please sign the same one.");

    const terms = await first<any>(c.env.DB, "SELECT * FROM contract_terms WHERE id = ?", q.terms_version_id) ?? await first<any>(c.env.DB, "SELECT * FROM contract_terms ORDER BY id DESC LIMIT 1");
    const content: SignedContent = {
      quoteId: q.id, title: q.title, customer: q.customer_name, address: q.address, option: { tier: o.tier, name: o.name },
      lines: o.lines.map((l: any) => ({ name: l.name, qty: l.qty, unit: l.unit, priceCents: l.price_cents, recurring: l.recurring, taxable: !!l.taxable })),
      schedule: scheduleText(o.lines), totals: { oneTimeCents: o.sum.oneTimeCents, perVisitCents: o.sum.perVisitCents, seasonCents: o.sum.seasonCents, depositCents: depositCents(o.sum.oneTimeCents, q.deposit_pct), taxRatePct: q.taxRate },
      termsSha256: terms.sha256, changeOrderOf: q.parent_quote_id ?? null,
    };
    const contentSha = await contentHash(content);
    const sigPng = String(f.sig ?? "").startsWith("data:image/png;base64,") && String(f.sig).length < 400_000 ? String(f.sig) : null;
    const signedAt = new Date().toISOString();
    const ipAddr = c.req.header("cf-connecting-ip") ?? "unknown";
    const device = (c.req.header("user-agent") ?? "unknown").slice(0, 250);
    const inPerson = f.inperson === "1" && c.get("owner");
    await run(c.env.DB, "UPDATE signatures SET status = 'signed', consent = 1, code_confirmed = 1, typed_name = ?, signature_png = ?, option_id = ?, signed_at = ?, ip = ?, user_agent = ?, content_sha256 = ?, terms_sha256 = ?, in_person = ? WHERE id = ?",
      typed, sigPng, o.id, signedAt, ipAddr, device, contentSha, terms.sha256, inPerson ? 1 : 0, sg.id);

    // Locked PDF with certificate, stored with its own fingerprint.
    const b = c.get("settings").brand;
    const pdf = await buildSignedPdf({ business: b, content, terms: terms.text, signaturePng: sigPng ? Uint8Array.from(atob(sigPng.split(",")[1]), (ch) => ch.charCodeAt(0)) : null,
      cert: { id: sg.id, signerName: sg.signer_name ?? typed, typedName: typed, email: sg.signer_email, phone: sg.signer_phone, codeConfirmed: true, signedAt, ip: ipAddr, device, contentSha256: contentSha, termsSha256: terms.sha256, consent: CONSENT_TEXT, inPerson: !!inPerson },
      verifyUrl: `${base(c)}/verify/${sg.id}` });
    const pdfSha = await sha256Hex(pdf);
    const key = `signed/${q.customer_id}/${sg.id}.pdf`;
    await c.env.FILES.put(key, pdf, { httpMetadata: { contentType: "application/pdf" }, customMetadata: { sha256: pdfSha } });
    await run(c.env.DB, "UPDATE signatures SET pdf_key = ?, pdf_sha256 = ? WHERE id = ?", key, pdfSha, sg.id);
    const doc = await run(c.env.DB, "INSERT INTO documents (customer_id, quote_id, signature_id, name, r2_key, sha256) VALUES (?,?,?,?,?,?)", q.customer_id, q.id, sg.id, `${q.kind === "change_order" ? "Change order" : "Signed agreement"}: ${q.title} (${typed})`, key, pdfSha);
    await audit(c.env.DB, "quote_signed", { customerId: q.customer_id, entity: "quote", entityId: q.id, who: "customer", detail: `${typed} signed ${o.name}${inPerson ? " in person" : ""}; fingerprint ${contentSha.slice(0, 12)}` });
    await queueMessage(x(c), { customerId: q.customer_id, template: "signed_copy", channel: sg.signer_email ? "email" : "sms", to: sg.signer_email ?? sg.signer_phone, vars: { first: firstName(typed), link: `${base(c)}/c/${t}/doc/${doc.id}` } });

    const waiting = await val<number>(c.env.DB, "SELECT COUNT(*) FROM signatures WHERE quote_id = ? AND status != 'signed'", q.id);
    if (waiting) return c.redirect(`/c/${t}/doc/${doc.id}?ok=${encodeURIComponent("Signed. We're waiting for the other signer.")}`);
    const depositInv = await onFullySigned(c, q, o);
    if (depositInv) return c.redirect(`/c/${t}/invoice/${depositInv}?ok=${encodeURIComponent("Signed! One last step: the deposit.")}`);
    return c.redirect(`/c/${t}/doc/${doc.id}?ok=${encodeURIComponent("Signed! A copy is on its way to you.")}`);
  });

  // Small add-ons under the owner's limit: approve with one tap, no full contract.
  app.post("/c/:token/addon/:id", async (c) => {
    const r = await custAndQuote(c);
    if (!r) return notFound(c);
    const { q } = r;
    const o = q.options[0];
    if (!o || q.kind !== "addon" || o.sum.oneTimeCents + o.sum.perVisitCents > c.get("settings").business.smallAddonCents) return c.redirect(`/c/${c.req.param("token")}/quote/${q.id}`);
    await run(c.env.DB, "UPDATE quotes SET status = 'signed', chosen_option_id = ?, signed_at = datetime('now'), stage_key = 'signed' WHERE id = ?", o.id, q.id);
    await audit(c.env.DB, "addon_approved", { customerId: q.customer_id, entity: "quote", entityId: q.id, who: "customer", detail: `${q.title}: ${fmt(o.sum.oneTimeCents)} (approved with one tap from ${c.req.header("cf-connecting-ip") ?? "unknown"})` });
    await onFullySigned(c, q, o, true);
    return c.redirect(`/c/${c.req.param("token")}?ok=${encodeURIComponent("Approved! We'll add it to an upcoming visit.")}`);
  });

  // Documents
  app.get("/c/:token/doc/:id", async (c) => {
    const cust = await customerFromToken(c.env.DB, c.req.param("token"));
    const d = cust ? await first<any>(c.env.DB, "SELECT * FROM documents WHERE id = ? AND customer_id = ?", Number(c.req.param("id")), cust.id) : null;
    if (!d) return notFound(c);
    const sg = d.signature_id ? await first<any>(c.env.DB, "SELECT * FROM signatures WHERE id = ?", d.signature_id) : null;
    const t = c.req.param("token");
    return customerPage(c, d.name, html`<h1>${d.name}</h1><div class="card"><p><a class="btn primary big" href="/c/${t}/doc/${d.id}/pdf">📄 Download PDF</a></p>
${sg ? html`<dl class="kv"><dt>Signed by</dt><dd>${sg.typed_name}</dd><dt>When</dt><dd>${new Date(sg.signed_at).toLocaleString("en-US", { timeZone: "America/Los_Angeles" })}</dd><dt>Code confirmed</dt><dd>Yes</dd><dt>Fingerprint</dt><dd style="word-break:break-all;font-size:.8rem">${d.sha256}</dd></dl>
<p class="muted">Anyone can check this PDF hasn't been changed at <a href="/verify/${sg.id}">${base(c)}/verify/${sg.id}</a>. Want a paper copy? Just ask, no charge.</p>` : ""}</div><p><a href="/c/${t}">← Back to your page</a></p>`);
  });
  app.get("/c/:token/doc/:id/pdf", async (c) => {
    const cust = await customerFromToken(c.env.DB, c.req.param("token"));
    const d = cust ? await first<any>(c.env.DB, "SELECT * FROM documents WHERE id = ? AND customer_id = ?", Number(c.req.param("id")), cust.id) : null;
    if (!d) return notFound(c);
    return pdfResponse(c, d.r2_key, d.name);
  });
  app.get("/docs/sig/:id", async (c) => {
    const sg = await first<any>(c.env.DB, "SELECT * FROM signatures WHERE id = ?", c.req.param("id"));
    return sg?.pdf_key ? pdfResponse(c, sg.pdf_key, `signed-${sg.id}`) : c.notFound();
  });
  app.get("/docs/:id", async (c) => {
    const d = await first<any>(c.env.DB, "SELECT * FROM documents WHERE id = ?", Number(c.req.param("id")));
    return d ? pdfResponse(c, d.r2_key, d.name) : c.notFound();
  });

  // Verify: upload a signed PDF, see if it matches what was stored.
  app.get("/verify/:sigId", async (c) => {
    const sg = await first<any>(c.env.DB, "SELECT s.*, q.title FROM signatures s JOIN quotes q ON q.id = s.quote_id WHERE s.id = ? AND s.status = 'signed'", c.req.param("sigId"));
    if (!sg) return plainPage(c, "Verify", html`<div class="card"><h1>No signature with that ID</h1></div>`);
    return plainPage(c, "Verify a signature", html`<h1>Check a signed document</h1><div class="card"><dl class="kv"><dt>Document</dt><dd>${sg.title}</dd><dt>Signed by</dt><dd>${sg.typed_name}</dd><dt>Signed</dt><dd>${sg.signed_at}</dd><dt>PDF fingerprint</dt><dd style="word-break:break-all;font-size:.8rem">${sg.pdf_sha256 ?? "(none)"}</dd></dl></div>
<form class="card" method="post" action="/verify/${sg.id}" enctype="multipart/form-data"><label for="f">Choose the PDF you have</label><input id="f" type="file" name="file" accept="application/pdf" required><p><button class="btn primary">Check it</button></p><p class="muted">The file is checked and thrown away; it isn't saved.</p></form>`);
  });
  app.post("/verify/:sigId", async (c) => {
    const sg = await first<any>(c.env.DB, "SELECT * FROM signatures WHERE id = ?", c.req.param("sigId"));
    const f = await c.req.parseBody();
    const file = f.file as File;
    if (!sg || !file || typeof file !== "object") return c.redirect(`/verify/${c.req.param("sigId")}`);
    const h = await sha256Hex(new Uint8Array(await file.arrayBuffer()));
    const match = !!sg.pdf_sha256 && h === sg.pdf_sha256;
    return plainPage(c, "Result", html`<div class="card" style="text-align:center"><div style="font-size:3rem">${match ? "✅" : "❌"}</div><h1>${match ? "Match: this is the signed document, unchanged." : "No match: this file is not the signed original (or it was changed)."}</h1><p class="muted" style="word-break:break-all;font-size:.8rem">Your file: ${h}<br>Signed original: ${sg.pdf_sha256}</p><p><a href="/verify/${sg.id}">Check another</a></p></div>`);
  });
}

async function pdfResponse(c: C, key: string, name: string) {
  const obj = await c.env.FILES.get(key);
  if (!obj) return c.notFound();
  return c.body(obj.body, 200, { "content-type": "application/pdf", "content-disposition": `inline; filename="${name.replace(/[^\w .-]/g, "").slice(0, 80)}.pdf"` });
}

const maskTo = (sg: any) => sg.signer_phone ? `your phone ending ${String(sg.signer_phone).replace(/\D/g, "").slice(-4)}` : sg.signer_email ? sg.signer_email.replace(/^(.).*(@.*)$/, "$1•••$2") : "you";

async function pickSigner(c: C, q: LoadedQuote, linkToken?: string | null) {
  if (linkToken) return first<any>(c.env.DB, "SELECT * FROM signatures WHERE quote_id = ? AND link_token = ?", q.id, linkToken);
  let sg = await first<any>(c.env.DB, "SELECT * FROM signatures WHERE quote_id = ? ORDER BY rowid LIMIT 1", q.id);
  if (!sg) {
    const ct = await first<any>(c.env.DB, "SELECT * FROM contacts WHERE customer_id = ? ORDER BY is_primary DESC LIMIT 1", q.customer_id);
    const { randomToken } = await import("../lib/crypto");
    await run(c.env.DB, "INSERT INTO signatures (id, quote_id, customer_id, signer_name, signer_email, signer_phone, link_token) VALUES (?,?,?,?,?,?,?)", `sig_${randomToken(14)}`, q.id, q.customer_id, ct?.name ?? q.customer_name, ct?.email ?? null, ct?.phone ?? null, randomToken(20));
    sg = await first<any>(c.env.DB, "SELECT * FROM signatures WHERE quote_id = ? ORDER BY rowid LIMIT 1", q.id);
  }
  return sg;
}

/**
 * Everyone has signed: the pipeline moves to Signed, a deposit invoice opens, a job is created for one-time work (with a
 * proposed first day), and recurring lines become service plans whose visits are added to the schedule as proposed.
 * Returns the deposit invoice id when there is one to pay.
 */
export async function onFullySigned(c: C, q: LoadedQuote, o: any, small = false): Promise<number | null> {
  const db = c.env.DB;
  const s = c.get("settings");
  const today = seattleToday();
  await run(db, "UPDATE quotes SET status = 'signed', chosen_option_id = ?, signed_at = datetime('now'), stage_key = 'signed', stage_changed_at = datetime('now') WHERE id = ?", o.id, q.id);
  if (q.kind === "renewal" && q.plan_id) {
    // A renewal keeps the same plan: next season's price takes effect, nothing new is created.
    const price = o.lines.reduce((a: number, l: any) => a + lineCents(l.qty, l.price_cents), 0);
    const plan = await first<any>(db, "SELECT * FROM service_plans WHERE id = ?", q.plan_id);
    if (plan) {
      const seasons = Math.max(1, Math.round(plan.season_total_cents / Math.max(1, plan.price_cents)));
      await run(db, "UPDATE service_plans SET renewal_status = 'accepted', renewal_price_cents = ?, price_cents = ?, season_total_cents = ?, year = year + 1, status = 'active' WHERE id = ?", price, price, price * seasons, q.plan_id);
      await audit(db, "renewal_accepted", { customerId: q.customer_id, entity: "plan", entityId: q.plan_id, who: "customer", detail: `${fmt(plan.price_cents)} → ${fmt(price)} per visit` });
    }
    return null;
  }
  if (q.parent_quote_id) await audit(db, "change_order_signed", { customerId: q.customer_id, entity: "quote", entityId: q.parent_quote_id, detail: `#${q.id}` });
  const oneTime = o.lines.filter((l: any) => !l.recurring);
  const recurring = o.lines.filter((l: any) => l.recurring);
  let depositInv: number | null = null;
  if (oneTime.length && on(c, "jobs")) {
    const price = oneTime.reduce((a: number, l: any) => a + lineCents(l.qty, l.price_cents), 0);
    const minutes = Math.round(oneTime.reduce((a: number, l: any) => a + l.qty * l.minutes_per_unit, 0));
    const materials = oneTime.filter((l: any) => /yard|plant/.test(l.unit)).map((l: any) => ({ name: l.name, qty: l.qty, unit: l.unit.replace("per ", ""), costCents: Math.round(l.cost_cents) }));
    const job = await run(db, "INSERT INTO jobs (customer_id, property_id, quote_id, name, status, price_cents, materials_json) VALUES (?,?,?,?, 'scheduled', ?, ?)", q.customer_id, q.property_id, q.id, q.title, price, JSON.stringify(materials));
    // Propose the first open work day at least 3 days out; the owner accepts or drags it.
    const cap = dayMinutes(s.business) * s.business.crews;
    let d = addDays(today, 3);
    for (let i = 0; i < 30; i++, d = addDays(d, 1)) {
      if (!s.business.workDays.includes(weekday(d)) || s.business.closedDates.includes(d)) continue;
      const booked = (await val<number>(db, "SELECT COALESCE(SUM(planned_minutes),0) FROM visits WHERE date = ? AND status != 'skipped'", d)) ?? 0;
      if (booked + Math.min(minutes, cap) <= cap) break;
    }
    const days = Math.max(1, Math.ceil(minutes / cap));
    for (let k = 0; k < days; k++) {
      await run(db, "INSERT INTO visits (property_id, customer_id, job_id, date, position, title, checklist, planned_minutes, price_cents, weather_sensitive, status, proposed) VALUES (?,?,?,?,99,?,?,?,0,0,'scheduled',1)",
        q.property_id, q.customer_id, job.id, addDays(d, k), days > 1 ? `${q.title} (day ${k + 1} of ${days})` : q.title, (await import("../lib/visits")).checklistFor(q.title), Math.min(minutes - k * cap, cap));
    }
    const dep = depositCents(price, q.deposit_pct);
    if (dep > 0 && !small && on(c, "invoices")) {
      depositInv = await createInvoice(db, { customerId: q.customer_id, propertyId: q.property_id, quoteId: q.id, jobId: job.id, kind: "deposit", taxRate: 0, status: "draft",
        lines: [{ name: `Deposit: ${q.deposit_pct}% of ${q.title} (applied to the final invoice)`, qty: 1, unit_cents: dep, taxable: false }] });
      await approveAndSend({ env: c.env, settings: s, features: c.get("features"), origin: base(c) }, depositInv, base(c), { noAutopay: true });
    }
  }
  if (recurring.length && on(c, "service_plans")) {
    const byCode = new Map<string, any[]>();
    for (const l of recurring) { if (!byCode.has(l.recurring)) byCode.set(l.recurring, []); byCode.get(l.recurring)!.push(l); }
    const prop = await first<any>(db, "SELECT * FROM properties WHERE id = ?", q.property_id);
    for (const [code, ls] of byCode) {
      const preset = presetByCode(code);
      if (!preset) continue;
      const price = ls.reduce((a: number, l: any) => a + lineCents(l.qty, l.price_cents), 0);
      const minutes = Math.max(10, Math.round(ls.reduce((a: number, l: any) => a + l.qty * l.minutes_per_unit, 0)));
      const year = Number(today.slice(0, 4));
      let start = `${year}-${preset.seasonStart}`;
      if (start < addDays(today, -180)) start = `${year + 1}-${preset.seasonStart}`;
      const startDate = start < today ? today : start;
      const end = addDays(`${Number(start.slice(0, 4)) + 1}-${preset.seasonStart}`, -1);
      const seasonVisits = (await import("../lib/quotes")).visitsFor(code);
      const plan = await run(db, `INSERT INTO service_plans (customer_id, property_id, quote_id, name, frequency_by_month, season_start, season_end, home_weekday, billing_mode, price_cents, season_total_cents, planned_minutes, weather_sensitive, status, year) VALUES (?,?,?,?,?,?,?,?, 'per_visit', ?,?,?,?, 'active', ?)`,
        q.customer_id, q.property_id, q.id, `${ls.map((l: any) => l.name).join(" + ")} (${preset.name.toLowerCase()})`, JSON.stringify(preset.months), startDate, end, prop?.home_weekday ?? 2, price, price * seasonVisits, minutes, ls.some((l: any) => l.weather_sensitive) ? 1 : 0, Number(start.slice(0, 4)));
      const n = await schedulePlanVisits(db, plan.id, startDate, 6, true);
      await audit(db, "plan_started", { customerId: q.customer_id, entity: "plan", entityId: plan.id, detail: `${preset.name}: ${fmt(price)} per visit${n ? `; ${n} visits proposed on the schedule` : "; visits will be added when the season starts"}` });
    }
  }
  return depositInv;
}

export { w, statusPill, customerToken };
