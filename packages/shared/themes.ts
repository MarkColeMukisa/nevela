// The colours the phone app is drawn in, by theme. Each web look (apps/web/lib/theme.ts)
// has one here under the same name, so `nevela new` sets both to the one chosen, and the
// web and the phone look alike. "neutral" is the near-black on white apps had before there
// was a choice, the same as mono.
//
// The web apps' own looks are in apps/web/lib/theme.ts and app/globals.css; these are the
// same brand colours, for the phone.

export interface Palette {
  background: string;
  surface: string;
  border: string;
  text: string;
  muted: string;
  /** Buttons and the active tab. */
  brand: string;
  onBrand: string;
  danger: string;
  success: string;
  /** Charts, the icons on cards, the active tab: the one colour among the greys. */
  accent: string;
  accentSoft: string;
  tabBar: string;
}

export interface Theme {
  light: Palette;
  dark: Palette;
}

const light: Palette = {
  background: "#ffffff",
  surface: "#f6f6f7",
  border: "#e5e5e7",
  text: "#0a0a0a",
  muted: "#6b7280",
  brand: "#0a0a0a",
  onBrand: "#ffffff",
  danger: "#dc2626",
  success: "#16a34a",
  accent: "#4f46e5",
  accentSoft: "#eef2ff",
  tabBar: "#ffffff",
};

const dark: Palette = {
  background: "#0a0a0a",
  surface: "#18181b",
  border: "#27272a",
  text: "#fafafa",
  muted: "#9ca3af",
  brand: "#fafafa",
  onBrand: "#0a0a0a",
  danger: "#f87171",
  success: "#4ade80",
  accent: "#818cf8",
  accentSoft: "#1e1b4b",
  tabBar: "#18181b",
};

/** A theme that is the shared greys with its own colours on top. */
function tint(lightColours: Partial<Palette>, darkColours: Partial<Palette>): Theme {
  return { light: { ...light, ...lightColours }, dark: { ...dark, ...darkColours } };
}

const neutral = tint({}, {});

export const themes = {
  neutral,
  mono: neutral,
  default: tint(
    { brand: "#5b5bd6", accent: "#5b5bd6", accentSoft: "#eef0ff" },
    { brand: "#6e6ee6", onBrand: "#ffffff", accent: "#8b8bf0", accentSoft: "#1e1b4b" },
  ),
  coral: tint(
    { brand: "#e31c5f", accent: "#e31c5f", accentSoft: "#fde8ef" },
    { brand: "#e31c5f", onBrand: "#ffffff", accent: "#f0628f", accentSoft: "#3b0a1a" },
  ),
  amber: tint(
    { brand: "#ffd814", onBrand: "#0f1111", accent: "#b07d00", accentSoft: "#fff8d6" },
    { brand: "#ffd814", onBrand: "#0f1111", accent: "#ffd814", accentSoft: "#3a3000" },
  ),
  sky: tint(
    { brand: "#0051c3", accent: "#0051c3", accentSoft: "#e6effb" },
    { brand: "#2f74e0", onBrand: "#ffffff", accent: "#6aa2f0", accentSoft: "#0b2348" },
  ),
  emerald: tint(
    { brand: "#3ecf8e", onBrand: "#0f1f17", accent: "#11784a", accentSoft: "#e3f8ee" },
    { brand: "#3ecf8e", onBrand: "#0f1f17", accent: "#3ecf8e", accentSoft: "#0b2a1c" },
  ),
  // Grit's own four, with Grit's colours and its dark-mode lifts.
  aurola: tint(
    { brand: "#5b47e0", accent: "#5b47e0", accentSoft: "#efecfd" },
    { background: "#08090b", surface: "#15181c", border: "#23272d", tabBar: "#0f1114", brand: "#a99bff", onBrand: "#08090b", accent: "#a99bff", accentSoft: "#1d1840" },
  ),
  atlas: tint(
    { surface: "#f8fafc", border: "#e2e8f0", text: "#0f172a", muted: "#59687d", brand: "#2563eb", accent: "#2563eb", accentSoft: "#eff6ff" },
    { brand: "#60a5fa", onBrand: "#0a0a0f", accent: "#60a5fa", accentSoft: "#172554" },
  ),
  aurora: tint(
    { background: "#fbfbfd", surface: "#f5f5f7", border: "#d2d2d7", text: "#1d1d1f", muted: "#626266", brand: "#1d1d1f", accent: "#0071e3", accentSoft: "#e8f2fd" },
    { brand: "#f5f5f7", onBrand: "#1d1d1f", accent: "#4da3ff", accentSoft: "#0a2540" },
  ),
  pulse: tint(
    { background: "#f6f7f9", surface: "#ffffff", border: "#e0e4e9", text: "#1d1f26", muted: "#5c646f", brand: "#0051c3", accent: "#f6821f", accentSoft: "#fef0e4" },
    { brand: "#3b82f6", onBrand: "#0a0a0f", accent: "#f6821f", accentSoft: "#3a1e06" },
  ),
  // The Larex point of sale's: black and white like a receipt, its chart blue the one colour.
  checker: tint(
    { surface: "#fafafa", border: "#ebebeb", text: "#171717", muted: "#737373", brand: "#171717", accent: "#2a78d6", accentSoft: "#e8f1fb" },
    { surface: "#262626", border: "#404040", brand: "#fafafa", onBrand: "#171717", accent: "#3987e5", accentSoft: "#0d2540" },
  ),
} satisfies Record<string, Theme>;

export type ThemeName = keyof typeof themes;

/** The theme the app is drawn in: `nevela new` sets it to the look chosen for the web apps. */
export const theme: ThemeName = "neutral";
