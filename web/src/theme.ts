import { useSyncExternalStore } from "react";

export const themes = { system: "跟随系统", light: "浅色", dark: "深色" } as const;
export type Theme = keyof typeof themes;

declare global {
  interface Window {
    aegisTheme: { get(): Theme; set(theme: Theme): void };
  }
}

function subscribe(listener: () => void) {
  window.addEventListener("aegispi-theme", listener);
  return () => window.removeEventListener("aegispi-theme", listener);
}

export function useTheme() {
  return useSyncExternalStore(subscribe, window.aegisTheme.get);
}

export function setTheme(theme: Theme) {
  window.aegisTheme.set(theme);
}
