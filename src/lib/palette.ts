export interface PaletteVars {
  mocha: string;
  espresso: string;
  accent: string;
  accentStrong: string;
  sand: string;
  latte: string;
  blob1: string;
  blob2: string;
  blob3: string;
}

export interface Palette {
  id: string;
  name: string;
  light: PaletteVars;
  dark: PaletteVars;
}

export const PALETTES: Palette[] = [
  {
    id: "coffee",
    name: "Coffee",
    light: {
      mocha: "#A47C5B",
      espresso: "#5A4636",
      accent: "#A47C5B",
      accentStrong: "#5A4636",
      sand: "#EADFD3",
      latte: "#D9C4AE",
      blob1: "rgba(217,196,174,.55)",
      blob2: "rgba(234,223,211,.75)",
      blob3: "rgba(164,124,91,.18)",
    },
    dark: {
      mocha: "#C49A76",
      espresso: "#F3EAE1",
      accent: "#C49A76",
      accentStrong: "#D9C4AE",
      sand: "#342A23",
      latte: "#4C3D33",
      blob1: "rgba(164,124,91,.16)",
      blob2: "rgba(90,70,54,.28)",
      blob3: "rgba(196,154,118,.10)",
    },
  },
  {
    id: "ocean",
    name: "Ocean",
    light: {
      mocha: "#3E7CB1",
      espresso: "#1F3A4D",
      accent: "#3E7CB1",
      accentStrong: "#1F3A4D",
      sand: "#DCE8F1",
      latte: "#B9D2E6",
      blob1: "rgba(185,210,230,.55)",
      blob2: "rgba(220,232,241,.75)",
      blob3: "rgba(62,124,177,.18)",
    },
    dark: {
      mocha: "#6FA8D6",
      espresso: "#E6F0F7",
      accent: "#6FA8D6",
      accentStrong: "#BBD6EA",
      sand: "#22323D",
      latte: "#2E4557",
      blob1: "rgba(62,124,177,.16)",
      blob2: "rgba(31,58,77,.30)",
      blob3: "rgba(111,168,214,.10)",
    },
  },
  {
    id: "forest",
    name: "Forest",
    light: {
      mocha: "#4E7A5B",
      espresso: "#24382B",
      accent: "#4E7A5B",
      accentStrong: "#24382B",
      sand: "#DEE9DF",
      latte: "#C0D8C4",
      blob1: "rgba(192,216,196,.55)",
      blob2: "rgba(222,233,223,.75)",
      blob3: "rgba(78,122,91,.18)",
    },
    dark: {
      mocha: "#7FB08C",
      espresso: "#E7F1E9",
      accent: "#7FB08C",
      accentStrong: "#C3DCC8",
      sand: "#253228",
      latte: "#33473A",
      blob1: "rgba(78,122,91,.16)",
      blob2: "rgba(36,56,43,.30)",
      blob3: "rgba(127,176,140,.10)",
    },
  },
  {
    id: "rose",
    name: "Rose",
    light: {
      mocha: "#B0607A",
      espresso: "#432330",
      accent: "#B0607A",
      accentStrong: "#432330",
      sand: "#F1DFE6",
      latte: "#E4C3D0",
      blob1: "rgba(228,195,208,.55)",
      blob2: "rgba(241,223,230,.75)",
      blob3: "rgba(176,96,122,.18)",
    },
    dark: {
      mocha: "#D68FA6",
      espresso: "#F7E8EE",
      accent: "#D68FA6",
      accentStrong: "#EBC4D2",
      sand: "#3A2730",
      latte: "#513845",
      blob1: "rgba(176,96,122,.16)",
      blob2: "rgba(67,35,48,.30)",
      blob3: "rgba(214,143,166,.10)",
    },
  },
  {
    id: "violet",
    name: "Violet",
    light: {
      mocha: "#7460B0",
      espresso: "#2C2443",
      accent: "#7460B0",
      accentStrong: "#2C2443",
      sand: "#E4DFF1",
      latte: "#CBC3E4",
      blob1: "rgba(203,195,228,.55)",
      blob2: "rgba(228,223,241,.75)",
      blob3: "rgba(116,96,176,.18)",
    },
    dark: {
      mocha: "#A493D6",
      espresso: "#EFECF7",
      accent: "#A493D6",
      accentStrong: "#D3CBEB",
      sand: "#2A2740",
      latte: "#3B3654",
      blob1: "rgba(116,96,176,.16)",
      blob2: "rgba(44,36,67,.30)",
      blob3: "rgba(164,147,214,.10)",
    },
  },
  {
    id: "slate",
    name: "Slate",
    light: {
      mocha: "#5B6B7C",
      espresso: "#2A333D",
      accent: "#5B6B7C",
      accentStrong: "#2A333D",
      sand: "#E1E6EC",
      latte: "#C4CDD7",
      blob1: "rgba(196,205,215,.55)",
      blob2: "rgba(225,230,236,.75)",
      blob3: "rgba(91,107,124,.18)",
    },
    dark: {
      mocha: "#9AAAB9",
      espresso: "#EDF1F5",
      accent: "#9AAAB9",
      accentStrong: "#CAD4DE",
      sand: "#282F37",
      latte: "#3A444F",
      blob1: "rgba(91,107,124,.16)",
      blob2: "rgba(42,51,61,.30)",
      blob3: "rgba(154,170,185,.10)",
    },
  },
];

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  const full =
    h.length === 3
      ? h
          .split("")
          .map((c) => c + c)
          .join("")
      : h;
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mixHex(a: string, b: string, t: number): string {
  const [ar, ag, ab] = hexToRgb(a);
  const [br, bg, bb] = hexToRgb(b);
  const r = Math.round(ar + (br - ar) * t);
  const g = Math.round(ag + (bg - ag) * t);
  const bl = Math.round(ab + (bb - ab) * t);
  return `#${[r, g, bl].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export const DEFAULT_PALETTE_ID = "coffee";

export function applyPalette(id: string, theme: "light" | "dark") {
  const palette = PALETTES.find((p) => p.id === id) ?? PALETTES[0];
  const v = theme === "dark" ? palette.dark : palette.light;
  const root = document.documentElement;
  const set = (name: string, value: string) => root.style.setProperty(name, value);

  // Accent family
  set("--mocha", v.mocha);
  set("--espresso", v.espresso);
  set("--accent", v.accent);
  set("--accent-strong", v.accentStrong);
  set("--sand", v.sand);
  set("--latte", v.latte);
  set("--blob-1", v.blob1);
  set("--blob-2", v.blob2);
  set("--blob-3", v.blob3);

  if (theme === "dark") {
    // Full dark palette: tint canvas/surfaces/text/borders toward the accent so
    // the entire app changes color, not just borders.
    const canvas = mixHex("#1F1915", v.accent, 0.12);
    const surfaceBase = mixHex("#2A221C", v.accent, 0.14);
    const strongBase = mixHex("#30261F", v.accent, 0.16);
    const elevatedBase = mixHex("#3A2E26", v.accent, 0.16);
    set("--bg-canvas", canvas);
    set("--bg-surface", rgba(surfaceBase, 0.72));
    set("--bg-surface-strong", rgba(strongBase, 0.86));
    set("--bg-elevated", rgba(elevatedBase, 0.92));
    set("--bg-hover", rgba(v.accent, 0.1));
    set("--bg-selected", rgba(v.accent, 0.22));
    set("--bg-unread", rgba(v.accent, 0.14));
    set("--text-primary", v.espresso);
    set("--text-secondary", mixHex(v.espresso, "#1F1915", 0.38));
    set("--text-muted", mixHex(v.espresso, "#1F1915", 0.58));
    set("--border-glass", rgba("#FFFFFF", 0.1));
    set("--border-ring", rgba(v.sand, 0.12));
  } else {
    const canvas = mixHex("#FBF8F4", v.accent, 0.08);
    const surfaceBase = mixHex("#FFFFFF", v.accent, 0.04);
    const strongBase = mixHex("#FFFFFF", v.accent, 0.05);
    const elevatedBase = mixHex("#FFFFFF", v.accent, 0.05);
    set("--bg-canvas", canvas);
    set("--bg-surface", rgba(surfaceBase, 0.66));
    set("--bg-surface-strong", rgba(strongBase, 0.84));
    set("--bg-elevated", rgba(elevatedBase, 0.92));
    set("--bg-hover", rgba(v.accent, 0.1));
    set("--bg-selected", rgba(v.accent, 0.16));
    set("--bg-unread", rgba(mixHex("#EADFD3", v.accent, 0.2), 0.5));
    set("--text-primary", v.espresso);
    set("--text-secondary", mixHex(v.espresso, "#FBF8F4", 0.42));
    set("--text-muted", mixHex(v.espresso, "#FBF8F4", 0.58));
    set("--border-glass", rgba("#FFFFFF", 0.65));
    set("--border-ring", rgba(v.mocha, 0.16));
  }
}
