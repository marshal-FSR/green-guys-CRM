import { describe, expect, it } from "vitest";
import { app } from "../src/index";
import { FEATURES, FEATURE, PRESETS, isOn, ownerOf, dependents, patternRe } from "../src/lib/features";

// Every page belongs to a feature switch, so turning a feature off really removes it.
const sample = (p: string) => p.replace(/:[A-Za-z]+/g, "x1").replace(/\*$/, "anything");
const routes = [...new Set(app.routes.filter((r) => r.method !== "ALL").map((r) => r.path))];

describe("feature switches", () => {
  it("every page in the app is owned by a feature", () => {
    const orphans = routes.filter((p) => !ownerOf(sample(p)));
    expect(orphans).toEqual([]);
  });

  it("the most specific pattern wins", () => {
    expect(ownerOf("/c/abc123abc123abc123/quote/5/sign")?.key).toBe("signing");
    expect(ownerOf("/c/abc123abc123abc123")?.key).toBe("customer_page");
    expect(ownerOf("/settings/features")?.key).toBe("features");
    expect(ownerOf("/settings/customize")?.key).toBe("customize");
    expect(ownerOf("/chemicals")?.key).toBe("chemical_log");
  });

  it("patterns match whole paths only", () => {
    expect(patternRe("/quotes/:id").test("/quotes/7")).toBe(true);
    expect(patternRe("/quotes/:id").test("/quotes/7/send")).toBe(false);
    expect(patternRe("/visits/*").test("/visits")).toBe(true);
    expect(patternRe("/visits/*").test("/visitsX")).toBe(false);
  });

  it("defaults: core is always on, extras start off", () => {
    expect(isOn("core", { core: false })).toBe(true);
    expect(isOn("chemical_log", {})).toBe(false);
    expect(isOn("quotes", {})).toBe(true);
  });

  it("turning a feature off turns off what depends on it", () => {
    expect(isOn("autopay", {})).toBe(true);
    expect(isOn("autopay", { payments: false })).toBe(false);
    expect(isOn("autopay", { invoices: false })).toBe(false);
    expect(dependents("payments")).toContain("autopay");
  });

  it("locked features cannot be turned off", () => {
    for (const k of ["core", "customers", "schedule", "messages", "settings", "property_record", "features"]) expect(FEATURE[k].locked).toBe(true);
  });

  it("every dependency names a real feature", () => {
    for (const f of FEATURES) for (const d of f.dependsOn ?? []) expect(FEATURE[d], `${f.key} -> ${d}`).toBeTruthy();
  });

  it("presets only name real features", () => {
    for (const p of Object.values(PRESETS)) for (const k of p.on) expect(FEATURE[k], k).toBeTruthy();
  });
});
