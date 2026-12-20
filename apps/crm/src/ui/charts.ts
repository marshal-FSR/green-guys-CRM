/**
 * Small server-drawn charts (plain HTML and CSS, no library). One series per chart in the brand green; status colors only
 * for status. Every chart has its numbers in a table underneath ("See the numbers"), and bars carry their value on hover.
 */
import { html, type Html } from "./html";

/** Vertical bars for a handful of periods. An optional dashed line marks a target on the same scale. Plain HTML, so labels stay readable on a phone. */
export function barChart(o: { title: string; bars: { label: string; value: number }[]; format: (v: number) => string; target?: { value: number; label: string } }): Html {
  const max = Math.max(1, ...o.bars.map((b) => b.value), o.target?.value ?? 0) * 1.12;
  const peak = o.bars.reduce((a, b, i) => (b.value > o.bars[a].value ? i : a), 0), last = o.bars.length - 1;
  const pct = (v: number) => ((v / max) * 100).toFixed(2);
  return html`<figure class="chart"><div class="plot" role="img" aria-label="${o.title}: ${o.bars.map((b) => `${b.label} ${o.format(b.value)}`).join(", ")}">
${o.target && o.target.value > 0 ? html`<div class="target" style="bottom:${pct(o.target.value)}%"><span>${o.target.label}: ${o.format(o.target.value)}</span></div>` : ""}
${o.bars.map((b, i) => html`<div class="bcol" title="${b.label}: ${o.format(b.value)}"><div class="bar" style="height:${b.value > 0 ? `max(2px, ${pct(b.value)}%)` : "0"}">${(i === peak || i === last) && b.value > 0 ? html`<b>${o.format(b.value)}</b>` : ""}</div></div>`)}</div>
<div class="axis" aria-hidden="true">${o.bars.map((b) => html`<span>${b.label}</span>`)}</div>
<details class="nums"><summary>See the numbers</summary><table>${o.bars.map((b) => html`<tr><td>${b.label}</td><td class="num">${o.format(b.value)}</td></tr>`)}</table></details></figure>`;
}

/** Horizontal bars that share one scale, for a short ranked or stepped list (a funnel, top customers). */
export function rowBars(o: { rows: { label: string; value: number; note?: string }[]; format: (v: number) => string }): Html {
  const max = Math.max(1, ...o.rows.map((r) => r.value));
  return html`<div class="rowbars">${o.rows.map((r) => html`<div class="rb" title="${r.label}: ${o.format(r.value)}"><div class="rb-l">${r.label}${r.note ? html` <small class="muted">${r.note}</small>` : ""}</div><div class="rb-t"><span style="width:${Math.max(r.value > 0 ? 1.5 : 0, (r.value / max) * 100).toFixed(1)}%"></span></div><div class="rb-v">${o.format(r.value)}</div></div>`)}</div>`;
}

/** One bar split into parts of a whole, each named in the legend with its amount (never color alone). */
export function splitBar(o: { label: string; parts: { label: string; value: number; color: string }[]; format: (v: number) => string }): Html {
  const total = o.parts.reduce((a, p) => a + p.value, 0);
  if (total <= 0) return html`<p class="empty mb0">Nothing to show.</p>`;
  return html`<div class="viz"><div class="stack" role="img" aria-label="${o.label}: ${o.parts.map((p) => `${p.label} ${o.format(p.value)}`).join(", ")}">${o.parts.filter((p) => p.value > 0).map((p) => html`<span style="flex:${p.value};background:${p.color}" title="${p.label}: ${o.format(p.value)}"></span>`)}</div>
<table class="legend">${o.parts.map((p) => html`<tr><td><i style="background:${p.color}"></i>${p.label}</td><td class="num">${o.format(p.value)}</td><td class="num">${Math.round((p.value / total) * 100)}%</td></tr>`)}</table></div>`;
}
