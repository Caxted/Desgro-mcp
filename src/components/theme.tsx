"use client";

import { useSyncExternalStore } from "react";
import { Icon } from "@/components/icons";

/** Light unless the owner picks dark. The layout's small script applies the saved choice before the first paint. */
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
const isDark = () => document.documentElement.dataset.theme === "dark";

function setDark(dark: boolean) {
  const root = document.documentElement;
  if (dark) root.dataset.theme = "dark";
  else delete root.dataset.theme;
  try {
    localStorage.setItem("dg_theme", dark ? "dark" : "light");
  } catch {
    /* private mode: it lasts until the page is closed */
  }
  listeners.forEach((l) => l());
}

export function ThemeToggle({ className }: { className: string }) {
  const dark = useSyncExternalStore(subscribe, isDark, () => false);
  return (
    <button type="button" className={className} onClick={() => setDark(!dark)}>
      <Icon name={dark ? "sun" : "moon"} size={19} />
      <span>{dark ? "Light look" : "Dark look"}</span>
    </button>
  );
}
