// The 10 app themes. Colours live in app/globals.css (html[data-theme="…"]); this list drives the picker.
export const THEMES = [
  { key: "midnight", name: "Midnight Lime", dark: true, swatch: ["#0b0b0d", "#17181c", "#c6f432"] },
  { key: "classic", name: "Classic Light", dark: false, swatch: ["#eef2f6", "#ffffff", "#0fa968"] },
  { key: "summer", name: "Summer", dark: false, swatch: ["#ffe7a3", "#00acc1", "#ff8a00"] },
  { key: "christmas", name: "White Christmas", dark: false, swatch: ["#f4f8fb", "#14532d", "#c62828"] },
  { key: "ocean", name: "Ocean Breeze", dark: true, swatch: ["#04121f", "#0b2236", "#22d3ee"] },
  { key: "sunset", name: "Sunset Glow", dark: true, swatch: ["#1a0b1f", "#2a1230", "#ff7a59"] },
  { key: "forest", name: "Forest", dark: true, swatch: ["#0b1410", "#12201a", "#4ade80"] },
  { key: "sakura", name: "Cherry Blossom", dark: false, swatch: ["#fff5f8", "#6d1b3b", "#e75480"] },
  { key: "autumn", name: "Autumn Harvest", dark: false, swatch: ["#f7efe5", "#3d2614", "#c2410c"] },
  { key: "royal", name: "Royal Gold", dark: true, swatch: ["#0a0f24", "#121a3a", "#e9c46a"] },
] as const;

export type ThemeKey = (typeof THEMES)[number]["key"];
export const DEFAULT_THEME: ThemeKey = "midnight";

export function applyTheme(key: string) {
  const t = THEMES.find((x) => x.key === key) ?? THEMES[0];
  const el = document.documentElement;
  el.dataset.theme = t.key;
  el.classList.toggle("dark", t.dark);
  try { localStorage.setItem("av-theme", t.key); } catch {}
}

// Runs before first paint (see app/layout.tsx). Old saved values "dark"/"light" map to Midnight/Classic.
export const THEME_BOOT_SCRIPT = `try{var k=localStorage.getItem('av-theme')||'midnight';if(k==='dark')k='midnight';if(k==='light')k='classic';var d=${JSON.stringify(Object.fromEntries(THEMES.map((t) => [t.key, t.dark])))};if(!(k in d))k='midnight';document.documentElement.dataset.theme=k;if(d[k])document.documentElement.classList.add('dark');}catch(e){document.documentElement.dataset.theme='midnight';document.documentElement.classList.add('dark');}`;
