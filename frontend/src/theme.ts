// Dark or light background. The choice is a per-browser convenience, so it lives in localStorage.
export type Theme = "dark" | "light";

const KEY = "clarivox-theme";

export function getTheme(): Theme {
  try {
    return window.localStorage.getItem(KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

export function applyTheme(theme: Theme) {
  document.documentElement.setAttribute("data-theme", theme);
  try {
    window.localStorage.setItem(KEY, theme);
  } catch {
    // Storage is blocked: the theme still applies for this visit.
  }
}