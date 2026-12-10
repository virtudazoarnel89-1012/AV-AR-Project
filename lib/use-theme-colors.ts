"use client";

import { useEffect, useState } from "react";

// Chart libraries need real colour values, not CSS variables. This reads the current theme's
// colours and updates them when the theme is toggled.
const KEYS = ["accent", "danger", "warn", "info", "sub", "line", "text", "card", "muted"] as const;
export type ThemeColors = Record<(typeof KEYS)[number], string>;

const FALLBACK: ThemeColors = {
  accent: "#c6f432", danger: "#f87171", warn: "#f59e0b", info: "#60a5fa",
  sub: "#a1a1aa", line: "#2a2b31", text: "#f4f4f5", card: "#151619", muted: "#1c1d21",
};

export function useThemeColors(): ThemeColors {
  const [colors, setColors] = useState<ThemeColors>(FALLBACK);
  useEffect(() => {
    const read = () => {
      const s = getComputedStyle(document.documentElement);
      setColors(Object.fromEntries(KEYS.map((k) => [k, s.getPropertyValue(`--${k}`).trim() || FALLBACK[k]])) as ThemeColors);
    };
    read();
    const obs = new MutationObserver(read);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => obs.disconnect();
  }, []);
  return colors;
}
