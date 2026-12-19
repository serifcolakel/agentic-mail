import { describe, expect, it } from "vitest";
import { applyPalette, DEFAULT_PALETTE_ID, PALETTES } from "./palette";

describe("palette", () => {
  it("has unique ids and a valid default", () => {
    const ids = PALETTES.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain(DEFAULT_PALETTE_ID);
  });

  it("applies palette variables for light and dark themes", () => {
    applyPalette("ocean", "dark");
    expect(document.documentElement.style.getPropertyValue("--accent")).toBe("#6FA8D6");

    applyPalette("ocean", "light");
    expect(document.documentElement.style.getPropertyValue("--accent")).toBe("#3E7CB1");
  });
});
