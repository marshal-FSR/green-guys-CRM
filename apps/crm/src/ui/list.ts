/** Shared list toolbar: search, filters, sort, and saved views (one tap to get back to a search you use often). */
import { html } from "./html";
import type { C } from "./layout";
import { all } from "../lib/db";
import { isOn } from "../lib/features";

export type ListOpts = { page: string; filters?: { name: string; label: string; options: [string, string][] }[]; sorts: [string, string][]; placeholder?: string };

export async function toolbar(c: C, o: ListOpts) {
  const q = c.req.query();
  const views = isOn("saved_views", c.get("features")) ? await all<any>(c.env.DB, "SELECT * FROM saved_views WHERE page = ? ORDER BY name", o.page) : [];
  const current = new URL(c.req.url).search.replace(/^\?/, "").replace(/(^|&)(ok|err)=[^&]*/g, "");
  return html`${views.length ? html`<div class="views">${views.map((v) => html`<span class="pill ${v.query === current ? "green" : "gray"}"><a href="?${v.query}">${v.name}</a> <form method="post" action="/views/${v.id}/delete" style="display:inline"><button style="border:0;background:none;cursor:pointer;color:inherit;padding:0" aria-label="Remove view ${v.name}">×</button></form></span>`)}</div>` : ""}
<form class="toolbar" method="get">
<input type="search" name="q" value="${q.q ?? ""}" placeholder="${o.placeholder ?? "Search"}" aria-label="Search">
${(o.filters ?? []).map((f) => html`<select name="${f.name}" aria-label="${f.label}" data-auto><option value="">${f.label}: all</option>${f.options.map(([v, l]) => html`<option value="${v}" ${q[f.name] === v ? "selected" : ""}>${l}</option>`)}</select>`)}
<select name="sort" aria-label="Sort" data-auto>${o.sorts.map(([v, l]) => html`<option value="${v}" ${q.sort === v ? "selected" : ""}>Sort: ${l}</option>`)}</select>
<button class="btn small">Go</button>
${isOn("saved_views", c.get("features")) && current ? html`<details style="display:inline-block"><summary class="btn small">Save view</summary><div class="card" style="position:absolute;z-index:20;margin-top:.3rem"><label>Name this view</label><input form="saveview" name="name" required placeholder="e.g. Overdue in Ballard"><button form="saveview" class="btn small primary" style="margin-top:.5rem">Save</button></div></details>` : ""}
</form>
<form id="saveview" method="post" action="/views/save"><input type="hidden" name="page" value="${o.page}"><input type="hidden" name="query" value="${current}"><input type="hidden" name="back" value="${c.req.path}"></form>`;
}

/** Turn ?sort=x into an ORDER BY, only from the allowed list. */
export const orderBy = (c: C, allowed: Record<string, string>, fallback: string) => allowed[c.req.query("sort") ?? ""] ?? allowed[fallback];
