/**
 * Built-in e-signing (no outside service). What the customer signs is snapshotted and fingerprinted (SHA-256), a locked
 * PDF is made with the quote, the terms, the signature and a certificate page, and the PDF gets its own fingerprint so
 * anyone can check later that it hasn't been changed (/verify/<id>). Follows ESIGN/UETA basics: consent to sign
 * electronically, a paper copy on request, and a signed copy sent.
 */
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { canonical, sha256Hex } from "./crypto";
import { fmt } from "./money";

export const CONSENT_TEXT = "I agree to sign electronically. I understand my electronic signature is as binding as a handwritten one, that I can ask for a paper copy at no charge, and that I can withdraw this consent before signing by contacting the business.";

export type SignedContent = {
  quoteId: number; title: string; customer: string; address: string; option: { tier: string; name: string };
  lines: { name: string; qty: number; unit: string; priceCents: number; recurring: string | null; taxable: boolean }[];
  schedule: string[]; totals: { oneTimeCents: number; perVisitCents: number; seasonCents: number; depositCents: number; taxRatePct: number };
  termsSha256: string; changeOrderOf?: number | null;
};

/** The fingerprint of exactly what was signed (lines, prices, schedule, terms version). Same content = same fingerprint. */
export const contentHash = (c: SignedContent) => sha256Hex(canonical(c));

export type Certificate = {
  id: string; signerName: string; typedName: string; email: string | null; phone: string | null; codeConfirmed: boolean; signedAt: string;
  ip: string; device: string; contentSha256: string; termsSha256: string; consent: string; inPerson: boolean;
};

/** Keep only what the built-in PDF fonts can draw. */
const safe = (s: string) => String(s ?? "").replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, "-").replace(/[^\x20-\x7E\n]/g, "");

function wrap(text: string, max: number, size: number, font: { widthOfTextAtSize(t: string, s: number): number }): string[] {
  const out: string[] = [];
  for (const para of safe(text).split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/)) {
      const t = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(t, size) > max && line) { out.push(line); line = word; } else line = t;
    }
    out.push(line);
  }
  return out;
}

export async function buildSignedPdf(p: { business: { name: string; phone: string; email: string; lni: string }; content: SignedContent; terms: string; signaturePng: Uint8Array | null; cert: Certificate; verifyUrl: string }): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`${p.business.name} agreement ${p.content.quoteId}`);
  doc.setProducer(`${p.business.name} CRM`);
  doc.setCreationDate(new Date(p.cert.signedAt));
  doc.setModificationDate(new Date(p.cert.signedAt));
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const green = rgb(0.12, 0.37, 0.23);
  const W = 612, H = 792, M = 54;
  let page = doc.addPage([W, H]);
  let y = H - M;
  const text = (t: string, o: { size?: number; b?: boolean; color?: any; x?: number } = {}) => {
    const size = o.size ?? 10;
    for (const ln of wrap(t, W - 2 * M - (o.x ?? 0), size, o.b ? bold : font)) {
      if (y < M + 20) { page = doc.addPage([W, H]); y = H - M; }
      page.drawText(ln, { x: M + (o.x ?? 0), y, size, font: o.b ? bold : font, color: o.color ?? rgb(0.11, 0.15, 0.13) });
      y -= size * 1.4;
    }
  };
  const gap = (n = 8) => { y -= n; };

  text(p.business.name, { size: 20, b: true, color: green });
  text(`${p.business.phone}  |  ${p.business.email}  |  WA contractor reg. ${p.business.lni}`, { size: 9 });
  gap(10);
  text(`${p.content.changeOrderOf ? "Change order" : "Landscaping services agreement"}: ${p.content.title}`, { size: 14, b: true });
  text(`Customer: ${p.content.customer}`); text(`Property: ${p.content.address}`);
  text(`Option chosen: ${p.content.option.name} (${p.content.option.tier})`, { b: true });
  gap();
  for (const l of p.content.lines) {
    text(`${l.name}  -  ${l.qty} ${l.unit}  -  ${fmt(l.priceCents)} each${l.recurring ? ` per visit (${l.recurring.replace(/_/g, " ")})` : ""}${l.taxable ? "" : " (not taxed)"}`, { x: 10 });
  }
  gap();
  const t = p.content.totals;
  if (t.oneTimeCents) text(`One-time work: ${fmt(t.oneTimeCents)} plus WA sales tax (${t.taxRatePct}%)`);
  if (t.perVisitCents) text(`Recurring: ${fmt(t.perVisitCents)} per visit plus tax; season estimate ${fmt(t.seasonCents)}`);
  if (t.depositCents) text(`Deposit due at signing: ${fmt(t.depositCents)}`, { b: true });
  if (p.content.schedule.length) { gap(); text("Schedule", { b: true }); for (const s of p.content.schedule) text(`- ${s}`, { x: 10 }); }

  page = doc.addPage([W, H]); y = H - M;
  text("Terms", { size: 14, b: true, color: green }); gap(4);
  text(p.terms, { size: 9 });

  page = doc.addPage([W, H]); y = H - M;
  text("Signature", { size: 14, b: true, color: green }); gap(4);
  if (p.signaturePng) {
    try {
      const img = await doc.embedPng(p.signaturePng);
      const scale = Math.min(300 / img.width, 100 / img.height);
      page.drawImage(img, { x: M, y: y - img.height * scale, width: img.width * scale, height: img.height * scale });
      y -= img.height * scale + 10;
    } catch { text("(drawn signature could not be read; typed name below is the signature)"); }
  }
  text(`Signed by: ${p.cert.typedName}`, { b: true });
  gap(14);
  text("Certificate of signing", { size: 14, b: true, color: green }); gap(4);
  const rows: [string, string][] = [
    ["Signature ID", p.cert.id], ["Signer", p.cert.signerName], ["Typed name", p.cert.typedName], ["Email", p.cert.email ?? "-"], ["Phone", p.cert.phone ?? "-"],
    ["6-digit code confirmed", p.cert.codeConfirmed ? "Yes" : "No"], ["Signed at (UTC)", p.cert.signedAt], ["IP address", p.cert.ip], ["Device / browser", p.cert.device],
    ["Signed in person", p.cert.inPerson ? "Yes (on the business's device)" : "No"],
    ["Fingerprint of what was signed (SHA-256)", p.cert.contentSha256], ["Terms version fingerprint (SHA-256)", p.cert.termsSha256],
    ["Consent", p.cert.consent],
  ];
  for (const [k, v] of rows) { text(k, { size: 8, b: true }); text(v, { size: 9, x: 8 }); gap(2); }
  gap(8);
  text(`Check this document has not been changed: ${p.verifyUrl}`, { size: 9, color: green });
  return doc.save({ useObjectStreams: false });
}

export const DEFAULT_TERMS = `LANDSCAPING SERVICES AGREEMENT (TEMPLATE)

1. The work. We will do the work in the option you chose, at the property listed, in a careful and workmanlike way. Recurring visits happen on the schedule shown, weather permitting.

2. Weather. Seattle rains. We work in light rain. When heavy rain is forecast (more than a quarter inch), we may move mowing visits to the next dry day and tell you the new date. A moved visit is not a missed visit.

3. Prices and tax. Prices are as listed. Washington sales tax is added at the rate for your property's address. Recurring prices hold for the season shown; we will offer next season's price before it starts and you can accept or decline.

4. Paying. One-time work: the deposit shown is due at signing and the balance when the work is done. Recurring work is billed per visit or as an even monthly amount, as chosen. Invoices are due within 15 days. If you turn on autopay, we charge the card or bank account you saved when each invoice is approved; you can turn it off anytime on your customer page.

5. Skips and pauses. You can ask to skip a visit or pause service from your customer page or by message at least 24 hours ahead. Skipped visits are not billed on per-visit plans.

6. Access and safety. Please keep gates unlocked on service days, secure pets, and tell us about anything hidden in the lawn (sprinkler heads, wires, invisible fences). We are not responsible for damage to unmarked hidden items.

7. Plants. New plants are guaranteed for one season if watered as instructed. Plants damaged by drought, freezing, animals or lack of water are not covered.

8. Changes. Changes to signed work are made with a written change order that you sign.

9. Ending service. Either of us can end recurring service with 14 days' notice. You pay for work done up to then.

10. Electronic signature. You agreed to sign electronically. You can ask for a paper copy at no charge. A signed copy is sent to you and kept on your customer page.

11. Contractor registration. We are registered with Washington State Department of Labor & Industries; our registration number is on this agreement.`;
