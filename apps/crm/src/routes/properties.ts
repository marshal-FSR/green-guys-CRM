/** Property: the main record for a landscaper. Access notes, satellite map measuring, photos, plan, visit history, real minutes. */
import type { Hono } from "hono";
import type { AppEnv } from "../lib/env";
import { html, jsonScript, raw } from "../ui/html";
import { page, w, back, statusPill, fl } from "../ui/layout";
import { all, audit, first, run } from "../lib/db";
import { areaTotals, AREA_KINDS, type AreaCollection } from "../lib/geo";
import { lookupTax } from "../lib/tax";
import { WEEKDAYS } from "../lib/plans";
import { actualMinutes } from "../lib/visits";
import { customInputs, customDisplay, saveCustom } from "../ui/custom";
import { niceDate, on } from "./core";
import { fmt } from "../lib/money";

export const MAP_HEAD = html`<link rel="stylesheet" href="/static/leaflet.css"><script src="/static/leaflet.js"></script>`;
/** Satellite (Esri World Imagery) with street names on top, plus a plain street map. */
export const MAP_LAYERS_JS = `
function ggLayers(map){var sat=L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',{maxZoom:21,maxNativeZoom:19,attribution:'Imagery &copy; Esri'});
var labels=L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}',{maxZoom:21,maxNativeZoom:19,opacity:.7});
var street=L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; OpenStreetMap'});
var sl=L.layerGroup([sat,labels]);sl.addTo(map);L.control.layers({'Satellite':sl,'Street map':street}).addTo(map);}
L.Marker.prototype.options.icon=L.divIcon({className:'gg-pin',html:'<span></span>',iconSize:[24,24],iconAnchor:[12,24],tooltipAnchor:[0,-20]});
`;

export function propertyRoutes(app: Hono<AppEnv>) {
  app.post("/properties/new", async (c) => {
    const f = await c.req.parseBody();
    const cid = Number(f.customer_id);
    const address = String(f.address ?? "").trim();
    const tax = on(c, "wa_tax") ? await lookupTax(address) : null;
    const r = await run(c.env.DB, "INSERT INTO properties (customer_id, address, tax_rate, tax_code) VALUES (?,?,?,?)", cid, address, tax?.pct ?? c.get("settings").business.taxFallbackPct, tax?.code ?? null);
    await audit(c.env.DB, "property_added", { customerId: cid, entity: "property", entityId: r.id, detail: address });
    return c.redirect(`/properties/${r.id}/edit?ok=Added`);
  });

  app.get("/properties/:id", async (c) => {
    const db = c.env.DB;
    const id = Number(c.req.param("id"));
    const p = await first<any>(db, "SELECT p.*, c.name FROM properties p JOIN customers c ON c.id = p.customer_id WHERE p.id = ?", id);
    if (!p) return c.notFound();
    const visits = await all<any>(db, "SELECT * FROM visits WHERE property_id = ? ORDER BY date DESC LIMIT 30", id);
    const done = visits.filter((v) => v.status === "done").map(actualMinutes).filter((m) => m > 0);
    const avg = done.length ? Math.round(done.reduce((a, b) => a + b, 0) / done.length) : null;
    const plans = on(c, "service_plans") ? await all<any>(db, "SELECT * FROM service_plans WHERE property_id = ?", id) : [];
    const photos = on(c, "photos") ? await all<any>(db, "SELECT * FROM visit_photos WHERE property_id = ? ORDER BY id DESC LIMIT 12", id) : [];
    const plants = on(c, "plant_notes") ? await all<any>(db, "SELECT * FROM plant_notes WHERE property_id = ? ORDER BY planted_on DESC", id) : [];
    return page(c, p.address, html`${back(`/customers/${p.customer_id}`, p.name)}<h1>${p.address.split(",")[0]}</h1><p class="muted mt0">${p.address}${p.neighborhood ? ` · ${p.neighborhood}` : ""}</p>
<div class="access"><strong>Access</strong><dl class="kv" style="margin-top:.4rem">
${p.gate_code ? html`<dt>${fl(c, "property", "gate_code", "Gate code")}</dt><dd style="font-size:1.2rem">${p.gate_code}</dd>` : ""}${p.dog ? html`<dt>🐕 Dog</dt><dd>${p.dog}</dd>` : ""}
${p.access_notes ? html`<dt>Access</dt><dd>${p.access_notes}</dd>` : ""}${p.parking ? html`<dt>Parking</dt><dd>${p.parking}</dd>` : ""}${p.irrigation ? html`<dt>Irrigation</dt><dd>${p.irrigation}</dd>` : ""}
${p.no_mow ? html`<dt>Don't mow</dt><dd>${p.no_mow}</dd>` : ""}${p.preferences ? html`<dt>Customer wants</dt><dd>${p.preferences}</dd>` : ""}${await customDisplay(c, "property", id)}</dl>
<p class="mb0"><a href="/properties/${id}/edit">Edit property details</a></p></div>
<div class="grid two" style="margin-top:1rem"><div class="card"><div class="spread"><h2>Measured areas</h2>${on(c, "map_measuring") ? html`<a class="btn small" href="/properties/${id}/map">🗺️ Draw on map</a>` : ""}</div>
<div class="stats"><div><div class="stat">${p.lawn_sqft.toLocaleString()}</div><div class="stat-label">Lawn sq ft</div></div><div><div class="stat">${p.beds_sqft.toLocaleString()}</div><div class="stat-label">Beds sq ft</div></div>
<div><div class="stat">${p.hardscape_sqft.toLocaleString()}</div><div class="stat-label">Hardscape sq ft</div></div><div><div class="stat">${p.hedge_ft.toLocaleString()}</div><div class="stat-label">Hedge ft</div></div></div>
${on(c, "map_measuring") && p.lat ? html`<div id="mini" class="map" style="height:220px;margin-top:.8rem"></div>` : ""}</div>
<div class="card"><h2>Service</h2>${plans.length ? plans.map((pl) => html`<p><a href="/plans/${pl.id}">${pl.name}</a> ${statusPill(pl.status)}<br><small>${fmt(pl.price_cents)} per visit · ${pl.home_weekday != null ? WEEKDAYS[pl.home_weekday] + "s" : ""}</small></p>`) : html`<p class="muted">No service plan.</p>`}
<dl class="kv"><dt>Average real time</dt><dd>${avg ? `${avg} min (${done.length} timed ${w(c, "Visits").toLowerCase()})` : "Not enough timed visits yet"}</dd>
${on(c, "wa_tax") ? html`<dt>WA sales tax</dt><dd>${p.tax_rate ?? "?"}%${p.tax_code ? ` (location ${p.tax_code})` : ""} <form method="post" action="/properties/${id}/tax" style="display:inline"><button class="btn small">Look up again</button></form></dd>` : ""}
${p.home_weekday != null ? html`<dt>Route day</dt><dd>${WEEKDAYS[p.home_weekday]}</dd>` : ""}</dl>
<div class="row">${on(c, "quotes") ? html`<a class="btn primary" href="/quotes/new?property=${id}">+ ${w(c, "Quote")}</a>` : ""}</div></div></div>
${on(c, "photos") ? html`<div class="card"><div class="spread"><h2>Photos</h2></div>${photos.length ? html`<div class="photos">${photos.map((ph) => html`<figure style="margin:0"><img src="/photo/${ph.id}" alt="${ph.kind} photo" loading="lazy"><figcaption><small>${ph.kind}</small></figcaption></figure>`)}</div>` : html`<p class="muted">No photos yet.</p>`}
<form method="post" action="/properties/${id}/photos" enctype="multipart/form-data" class="row" style="margin-top:.6rem"><input type="file" name="photo" accept="image/*" capture="environment" required style="flex:1"><button class="btn">Add photo</button></form></div>` : ""}
${on(c, "plant_notes") ? html`<div class="card"><h2>Plants</h2>${plants.length ? html`<table><tr><th>Plant</th><th>Where</th><th>Planted</th><th>Warranty</th></tr>${plants.map((pl) => html`<tr><td>${pl.plant}</td><td>${pl.location ?? ""}</td><td>${pl.planted_on ?? ""}</td><td>${pl.warranty_until ?? ""}</td></tr>`)}</table>` : html`<p class="muted">Nothing logged.</p>`}
<form method="post" action="/properties/${id}/plants" class="form-row three"><input name="plant" placeholder="Plant" required><input name="location" placeholder="Where"><input name="planted_on" type="date"><button class="btn">Add</button></form></div>` : ""}
<div class="card"><h2>${w(c, "Visit")} history</h2><div class="list">${visits.map((v) => html`<a class="item" href="/visits/${v.id}"><div class="spread"><span class="t">${niceDate(v.date)} · ${v.title}</span>${statusPill(v.status)}</div><small>${v.status === "done" && actualMinutes(v) ? `${actualMinutes(v)} min real · ` : ""}${v.planned_minutes} min planned</small></a>`)}</div>${visits.length ? "" : html`<p class="empty">None yet.</p>`}</div>`,
      { active: "customers", head: p.lat ? MAP_HEAD : "", scripts: p.lat && on(c, "map_measuring") ? html`<script>${jsonScript(null)};(function(){var p=${jsonScript({ lat: p.lat, lng: p.lng, areas: p.areas_geojson ? JSON.parse(p.areas_geojson) : null, colors: Object.fromEntries(AREA_KINDS.map((k) => [k.kind, k.color])) })};
${raw(MAP_LAYERS_JS.replace(/\n/g, ""))}var m=L.map('mini',{zoomControl:false,attributionControl:false,dragging:false,scrollWheelZoom:false}).setView([p.lat,p.lng],19);ggLayers(m);if(p.areas){var g=L.geoJSON(p.areas,{style:function(f){return{color:p.colors[f.properties.kind],weight:f.geometry.type==='LineString'?6:2,fillOpacity:.35}}}).addTo(m);try{m.fitBounds(g.getBounds(),{padding:[10,10]})}catch(e){}}})();</script>` : "" });
  });

  app.get("/properties/:id/edit", async (c) => {
    const id = Number(c.req.param("id"));
    const p = await first<any>(c.env.DB, "SELECT * FROM properties WHERE id = ?", id);
    if (!p) return c.notFound();
    const field = (k: string, label: string, ph = "") => html`<label for="${k}">${fl(c, "property", k, label)}</label><input id="${k}" name="${k}" value="${p[k] ?? ""}" placeholder="${ph}">`;
    return page(c, "Edit property", html`${back(`/properties/${id}`, p.address.split(",")[0])}<h1>Property details</h1><form class="card" method="post" action="/properties/${id}/edit" enctype="multipart/form-data">
${field("address", "Address")}<div class="form-row">${field("gate_code", "Gate code")}${field("dog", "Dog", "e.g. friendly lab, keep gate closed")}</div>
<div class="form-row">${field("parking", "Where to park")}${field("irrigation", "Irrigation controller", "e.g. garage, left wall")}</div>
${field("access_notes", "Access notes")}${field("no_mow", "Areas not to mow")}${field("preferences", "Customer preferences", "e.g. bag clippings")}
<label for="hw">Route day</label><select id="hw" name="home_weekday"><option value="">Not set</option>${WEEKDAYS.map((d, i) => html`<option value="${i}" ${p.home_weekday === i ? "selected" : ""}>${d}</option>`)}</select>
${on(c, "wa_tax") ? html`<label for="tax">WA sales tax rate (%)</label><input id="tax" name="tax_rate" type="number" step="0.01" value="${p.tax_rate ?? ""}">` : ""}
${await customInputs(c, "property", id)}<p><button class="btn primary big">Save</button></p></form>`, { active: "customers" });
  });
  app.post("/properties/:id/edit", async (c) => {
    const id = Number(c.req.param("id"));
    const f = await c.req.parseBody();
    const s = (k: string) => (String(f[k] ?? "").trim() || null);
    const p = await first<any>(c.env.DB, "SELECT * FROM properties WHERE id = ?", id);
    await run(c.env.DB, "UPDATE properties SET address = ?, gate_code = ?, dog = ?, parking = ?, irrigation = ?, access_notes = ?, no_mow = ?, preferences = ?, home_weekday = ?, tax_rate = COALESCE(?, tax_rate) WHERE id = ?",
      s("address") ?? p.address, s("gate_code"), s("dog"), s("parking"), s("irrigation"), s("access_notes"), s("no_mow"), s("preferences"), f.home_weekday === "" ? null : Number(f.home_weekday), f.tax_rate ? Number(f.tax_rate) : null, id);
    await saveCustom(c, "property", id, f);
    await audit(c.env.DB, "property_updated", { customerId: p.customer_id, entity: "property", entityId: id });
    return c.redirect(`/properties/${id}?ok=Saved`);
  });
  app.post("/properties/:id/tax", async (c) => {
    const id = Number(c.req.param("id"));
    const p = await first<any>(c.env.DB, "SELECT * FROM properties WHERE id = ?", id);
    const t = await lookupTax(p?.address);
    if (!t) return c.redirect(`/properties/${id}?err=${encodeURIComponent("The state's rate lookup didn't answer. The rate wasn't changed; you can type it on Edit.")}`);
    await run(c.env.DB, "UPDATE properties SET tax_rate = ?, tax_code = ? WHERE id = ?", t.pct, t.code, id);
    await audit(c.env.DB, "tax_rate_updated", { customerId: p.customer_id, entity: "property", entityId: id, detail: `${t.pct}% (location ${t.code})` });
    return c.redirect(`/properties/${id}?ok=${encodeURIComponent(`Tax rate is ${t.pct}%`)}`);
  });
  app.post("/properties/:id/photos", async (c) => {
    const id = Number(c.req.param("id"));
    const f = await c.req.parseBody();
    const file = f.photo as File;
    if (file && typeof file === "object" && file.size) {
      const key = `photos/property-${id}/${Date.now()}`;
      await c.env.FILES.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: file.type || "image/jpeg" } });
      await run(c.env.DB, "INSERT INTO visit_photos (property_id, kind, r2_key) VALUES (?, 'property', ?)", id, key);
    }
    return c.redirect(`/properties/${id}?ok=Photo+added`);
  });
  app.post("/properties/:id/plants", async (c) => {
    const id = Number(c.req.param("id"));
    const f = await c.req.parseBody();
    const planted = String(f.planted_on ?? "") || null;
    const warranty = planted ? `${Number(planted.slice(0, 4)) + 1}${planted.slice(4)}` : null;
    await run(c.env.DB, "INSERT INTO plant_notes (property_id, plant, location, planted_on, warranty_until) VALUES (?,?,?,?,?)", id, String(f.plant), String(f.location ?? ""), planted, warranty);
    return c.redirect(`/properties/${id}?ok=Saved`);
  });

  // --- Map measuring: draw shapes on satellite, square feet calculated and saved.
  app.get("/properties/:id/map", async (c) => {
    const id = Number(c.req.param("id"));
    const p = await first<any>(c.env.DB, "SELECT p.*, c.name FROM properties p JOIN customers c ON c.id = p.customer_id WHERE p.id = ?", id);
    if (!p) return c.notFound();
    const center = p.lat ? [p.lat, p.lng] : [c.get("settings").business.base.lat, c.get("settings").business.base.lng];
    return page(c, "Measure", html`${back(`/properties/${id}`, p.address.split(",")[0])}<div class="spread"><h1 class="mb0">Measure ${p.address.split(",")[0]}</h1><span class="muted">${p.name}</span></div>
<p class="muted">Pick what you're drawing, then tap the corners on the map. Tap <strong>Finish shape</strong> when done. Square feet add up by themselves.</p>
${p.lat ? "" : html`<div class="warn">This address isn't on the map yet. Drag the map to the property.</div>`}
<div class="row" style="margin-bottom:.6rem" role="group" aria-label="What are you drawing">${AREA_KINDS.map((k, i) => html`<button type="button" class="btn small kind ${i === 0 ? "primary" : ""}" data-kind="${k.kind}"><span style="display:inline-block;width:12px;height:12px;border-radius:3px;background:${k.color}"></span>${k.label}</button>`)}</div>
<div id="map" class="map" style="height:min(62vh,560px)"></div>
<div class="row" style="margin:.6rem 0"><button type="button" class="btn primary" id="finish">Finish shape</button><button type="button" class="btn" id="undo">Undo point</button><button type="button" class="btn danger" id="clearLast">Remove last shape</button></div>
<div class="card"><div class="stats" id="totals"></div><form method="post" action="/properties/${id}/areas" id="saveForm"><input type="hidden" name="geojson" id="gj"><button class="btn primary big" style="margin-top:.8rem">Save measurements</button></form></div>`,
      { active: "customers", head: MAP_HEAD, scripts: html`<script>(function(){var P=${jsonScript({ center, areas: p.areas_geojson ? JSON.parse(p.areas_geojson) : { type: "FeatureCollection", features: [] }, kinds: AREA_KINDS })};
${raw(MAP_LAYERS_JS.replace(/\n/g, ""))}
var map=L.map('map',{tap:true}).setView(P.center,${p.lat ? 20 : 15});ggLayers(map);
var kind='lawn',pts=[],temp=null,layers=L.layerGroup().addTo(map),fc=P.areas;var color=function(k){return(P.kinds.find(function(x){return x.kind===k})||{}).color};var isLine=function(k){return k==='hedge'};
function R(d){return d*Math.PI/180}function area(r){var t=0;for(var i=0;i<r.length;i++){var a=r[i],b=r[(i+1)%r.length];t+=R(b[0]-a[0])*(2+Math.sin(R(a[1]))+Math.sin(R(b[1])))}return Math.abs(t*6378137*6378137/2)*10.7639}
function len(cs){var m=0;for(var i=1;i<cs.length;i++){var a=cs[i-1],b=cs[i],dLat=R(b[1]-a[1]),dLng=R(b[0]-a[0]),h=Math.sin(dLat/2)*Math.sin(dLat/2)+Math.cos(R(a[1]))*Math.cos(R(b[1]))*Math.sin(dLng/2)*Math.sin(dLng/2);m+=2*6378137*Math.asin(Math.min(1,Math.sqrt(h)))}return m*3.28084}
function draw(){layers.clearLayers();var tot={lawn:0,beds:0,hardscape:0,hedge:0};fc.features.forEach(function(f){var k=f.properties.kind;if(f.geometry.type==='Polygon'){var a=area(f.geometry.coordinates[0]);tot[k]+=a;L.polygon(f.geometry.coordinates[0].map(function(c){return[c[1],c[0]]}),{color:color(k),weight:2,fillOpacity:.35}).bindTooltip(Math.round(a).toLocaleString()+' sq ft').addTo(layers)}else{var l=len(f.geometry.coordinates);tot[k]+=l;L.polyline(f.geometry.coordinates.map(function(c){return[c[1],c[0]]}),{color:color(k),weight:7}).bindTooltip(Math.round(l)+' ft').addTo(layers)}});
document.getElementById('totals').innerHTML=P.kinds.map(function(k){return '<div><div class="stat">'+Math.round(tot[k.kind]).toLocaleString()+'</div><div class="stat-label">'+k.label+(k.line?' ft':' sq ft')+'</div></div>'}).join('');document.getElementById('gj').value=JSON.stringify(fc)}
function drawTemp(){if(temp)map.removeLayer(temp);if(!pts.length)return;temp=isLine(kind)?L.polyline(pts,{color:color(kind),weight:7,dashArray:'6 6'}):L.polygon(pts,{color:color(kind),dashArray:'6 6',fillOpacity:.2});temp.addTo(map)}
map.on('click',function(e){pts.push([e.latlng.lat,e.latlng.lng]);drawTemp()});
document.querySelectorAll('.kind').forEach(function(b){b.addEventListener('click',function(){finish();kind=b.dataset.kind;document.querySelectorAll('.kind').forEach(function(x){x.classList.toggle('primary',x===b)})})});
function finish(){if(isLine(kind)?pts.length>=2:pts.length>=3){var cs=pts.map(function(p){return[p[1],p[0]]});if(!isLine(kind))cs.push(cs[0]);fc.features.push({type:'Feature',properties:{kind:kind},geometry:isLine(kind)?{type:'LineString',coordinates:cs}:{type:'Polygon',coordinates:[cs]}})}pts=[];drawTemp();draw()}
document.getElementById('finish').onclick=finish;document.getElementById('undo').onclick=function(){pts.pop();drawTemp()};document.getElementById('clearLast').onclick=function(){fc.features.pop();draw()};
document.getElementById('saveForm').addEventListener('submit',function(){finish()});draw();
if(fc.features.length){try{map.fitBounds(L.geoJSON(fc).getBounds(),{padding:[30,30]})}catch(e){}}})();</script>` });
  });
  app.post("/properties/:id/areas", async (c) => {
    const id = Number(c.req.param("id"));
    const f = await c.req.parseBody();
    let fc: AreaCollection;
    try { fc = JSON.parse(String(f.geojson)); } catch { return c.redirect(`/properties/${id}/map?err=Could+not+read+the+shapes`); }
    fc.features = (fc.features ?? []).filter((x) => x?.geometry && ["Polygon", "LineString"].includes(x.geometry.type)).slice(0, 200);
    const t = areaTotals(fc);
    const p = await first<any>(c.env.DB, "SELECT customer_id FROM properties WHERE id = ?", id);
    await run(c.env.DB, "UPDATE properties SET areas_geojson = ?, lawn_sqft = ?, beds_sqft = ?, hardscape_sqft = ?, hedge_ft = ? WHERE id = ?", JSON.stringify(fc), t.lawn, t.beds, t.hardscape, t.hedge, id);
    await audit(c.env.DB, "areas_measured", { customerId: p?.customer_id, entity: "property", entityId: id, detail: `lawn ${t.lawn.toLocaleString()} sq ft, beds ${t.beds.toLocaleString()} sq ft, hardscape ${t.hardscape.toLocaleString()} sq ft, hedge ${t.hedge} ft` });
    return c.redirect(on(c, "quotes") ? `/properties/${id}?ok=${encodeURIComponent("Measurements saved. Ready to quote.")}` : `/properties/${id}?ok=Saved`);
  });
}
