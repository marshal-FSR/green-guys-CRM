/** Owner-made custom fields (Customize page): shown on customer, property, quote and visit forms. */
import { html } from "./html";
import type { C } from "./layout";
import { all, run } from "../lib/db";
import { isOn } from "../lib/features";

export async function customInputs(c: C, entity: string, entityId: number | null) {
  if (!isOn("customize", c.get("features"))) return "";
  const fields = await all<any>(c.env.DB, "SELECT * FROM custom_fields WHERE entity = ? ORDER BY position, id", entity);
  if (!fields.length) return "";
  const vals = entityId ? Object.fromEntries((await all<any>(c.env.DB, `SELECT field_id, value FROM custom_values WHERE entity_id = ? AND field_id IN (${fields.map((f) => f.id).join(",")})`, entityId)).map((v) => [v.field_id, v.value])) : {};
  return html`${fields.map((f) => {
    const name = `cf_${f.id}`, v = vals[f.id] ?? "";
    if (f.type === "yesno") return html`<label class="check"><input type="checkbox" name="${name}" value="yes" ${v === "yes" ? "checked" : ""}> ${f.label}</label>`;
    if (f.type === "dropdown") return html`<label for="${name}">${f.label}</label><select id="${name}" name="${name}"><option value=""></option>${String(f.options ?? "").split(",").map((o) => o.trim()).filter(Boolean).map((o) => html`<option ${o === v ? "selected" : ""}>${o}</option>`)}</select>`;
    if (f.type === "photo") return html`<label for="${name}">${f.label}</label>${v ? html`<p><img src="/customers/file?key=${encodeURIComponent(v)}" alt="" style="max-width:160px;border-radius:8px"></p>` : ""}<input id="${name}" type="file" name="${name}" accept="image/*">`;
    const type = f.type === "number" ? "number" : f.type === "date" ? "date" : "text";
    return html`<label for="${name}">${f.label}</label><input id="${name}" type="${type}" name="${name}" value="${v}" ${type === "number" ? "step=any" : ""}>`;
  })}`;
}

export async function customDisplay(c: C, entity: string, entityId: number) {
  if (!isOn("customize", c.get("features"))) return "";
  const rows = await all<any>(c.env.DB, "SELECT f.label, f.type, v.value FROM custom_fields f JOIN custom_values v ON v.field_id = f.id WHERE f.entity = ? AND v.entity_id = ? AND v.value != '' ORDER BY f.position, f.id", entity, entityId);
  return rows.length ? html`${rows.map((r) => html`<dt>${r.label}</dt><dd>${r.type === "photo" ? html`<img src="/customers/file?key=${encodeURIComponent(r.value)}" alt="" style="max-width:120px;border-radius:8px">` : r.value}</dd>`)}` : "";
}

export async function saveCustom(c: C, entity: string, entityId: number, form: Record<string, any>) {
  const fields = await all<any>(c.env.DB, "SELECT * FROM custom_fields WHERE entity = ?", entity);
  for (const f of fields) {
    let v = form[`cf_${f.id}`];
    if (f.type === "photo") {
      if (v && typeof v === "object" && "arrayBuffer" in v && v.size > 0) {
        const key = `custom/${entity}/${entityId}/${f.id}-${Date.now()}`;
        await c.env.FILES.put(key, await v.arrayBuffer(), { httpMetadata: { contentType: v.type || "image/jpeg" } });
        v = key;
      } else continue;
    }
    if (f.type === "yesno") v = v === "yes" ? "yes" : "no";
    await run(c.env.DB, "INSERT INTO custom_values (field_id, entity_id, value) VALUES (?,?,?) ON CONFLICT(field_id, entity_id) DO UPDATE SET value = excluded.value", f.id, entityId, String(v ?? ""));
  }
}
