/**
 * Measuring from the satellite map: square feet of drawn shapes and feet of drawn lines (hedges). Pure; tested.
 * Shapes are GeoJSON, so coordinates are [longitude, latitude].
 */

const R = 6378137; // meters, same Earth size web maps use
const SQFT_PER_SQM = 10.7639;
const FT_PER_M = 3.28084;
const rad = (d: number) => (d * Math.PI) / 180;

/** Area of one ring on the globe (the method mapping libraries use), in square meters. */
export function ringAreaSqM(ring: [number, number][]): number {
  const n = ring.length;
  if (n < 3) return 0;
  let total = 0;
  for (let i = 0; i < n; i++) {
    const [lng1, lat1] = ring[i];
    const [lng2, lat2] = ring[(i + 1) % n];
    total += rad(lng2 - lng1) * (2 + Math.sin(rad(lat1)) + Math.sin(rad(lat2)));
  }
  return Math.abs((total * R * R) / 2);
}

export const polygonSqFt = (ring: [number, number][]) => Math.round(ringAreaSqM(ring) * SQFT_PER_SQM);

export function lineFt(coords: [number, number][]): number {
  let m = 0;
  for (let i = 1; i < coords.length; i++) {
    const [lng1, lat1] = coords[i - 1], [lng2, lat2] = coords[i];
    const dLat = rad(lat2 - lat1), dLng = rad(lng2 - lng1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
    m += 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
  }
  return Math.round(m * FT_PER_M);
}

export type AreaKind = "lawn" | "beds" | "hardscape" | "hedge";
export const AREA_KINDS: { kind: AreaKind; label: string; color: string; line?: boolean }[] = [
  { kind: "lawn", label: "Lawn", color: "#7bb661" },
  { kind: "beds", label: "Beds", color: "#b7794b" },
  { kind: "hardscape", label: "Hardscape", color: "#9aa3a0" },
  { kind: "hedge", label: "Hedge", color: "#2f7d4a", line: true },
];

type Feature = { type: "Feature"; properties: { kind: AreaKind; name?: string }; geometry: { type: "Polygon"; coordinates: [number, number][][] } | { type: "LineString"; coordinates: [number, number][] } };
export type AreaCollection = { type: "FeatureCollection"; features: Feature[] };

/** Totals by kind from a drawn collection. Holes are not supported (he draws beds as their own shapes). */
export function areaTotals(fc: AreaCollection | null | undefined) {
  const t = { lawn: 0, beds: 0, hardscape: 0, hedge: 0 };
  for (const f of fc?.features ?? []) {
    const k = f.properties?.kind;
    if (!(k in t)) continue;
    if (f.geometry.type === "Polygon") t[k] += polygonSqFt(f.geometry.coordinates[0] ?? []);
    else if (f.geometry.type === "LineString") t[k] += lineFt(f.geometry.coordinates);
  }
  return t;
}

/** Point in polygon (service area check). */
export function inside(pt: [number, number], ring: [number, number][]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/** A rectangle-ish shape around a point, for sample data: w x h feet, offset dx/dy feet from the point. */
export function rectAround(lat: number, lng: number, wFt: number, hFt: number, dxFt = 0, dyFt = 0): [number, number][] {
  const mLat = 111_320, mLng = 111_320 * Math.cos(rad(lat));
  const ft = 0.3048;
  const cx = lng + (dxFt * ft) / mLng, cy = lat + (dyFt * ft) / mLat;
  const hw = (wFt * ft) / 2 / mLng, hh = (hFt * ft) / 2 / mLat;
  return [[cx - hw, cy - hh], [cx + hw, cy - hh], [cx + hw, cy + hh], [cx - hw, cy + hh], [cx - hw, cy - hh]];
}
