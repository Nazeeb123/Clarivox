import { get } from "./api";

export type Preferences = Record<string, string | number | boolean>;

const STYLE_ID = "clarivox-accessibility-style";
const DEFAULT_TEXT_SIZE = 14;

// Accessibility rules applied through classes on <html>, so they work on every page.
const ACCESSIBILITY_CSS = `
html.clarivox-reduce-motion *,
html.clarivox-reduce-motion *::before,
html.clarivox-reduce-motion *::after {
  animation: none !important;
  transition: none !important;
  scroll-behavior: auto !important;
}
html.clarivox-high-contrast .card,
html.clarivox-high-contrast .btn,
html.clarivox-high-contrast .input,
html.clarivox-high-contrast .chip,
html.clarivox-high-contrast .settings-preference-section {
  border: 2px solid currentColor !important;
}
html.clarivox-high-contrast .muted {
  opacity: 1 !important;
}
html.clarivox-keyboard :focus-visible {
  outline: 3px solid #ffd60a !important;
  outline-offset: 2px;
}
html.clarivox-text-size body {
  font-size: var(--clarivox-text-size);
}
`;

export const PREFERENCES_EVENT = "clarivox-preferences-changed";

let cached: Preferences | null = null;
let pending: Promise<Preferences> | null = null;

function ensureStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = ACCESSIBILITY_CSS;
  document.head.appendChild(style);
}

/** Applies the accessibility preferences to the page. Safe to call with partial data. */
export function applyAccessibility(p: Preferences) {
  ensureStyle();
  const root = document.documentElement;
  root.classList.toggle("clarivox-reduce-motion", p.reduced_animations === true);
  root.classList.toggle("clarivox-high-contrast", p.high_contrast_mode === true);
  root.classList.toggle("clarivox-keyboard", p.keyboard_navigation !== false);

  // Only a non-default size changes the page, so existing layouts stay as they are by default.
  const size = Number(p.accessibility_text_size);
  const customSize = Number.isFinite(size) && size !== DEFAULT_TEXT_SIZE;
  root.classList.toggle("clarivox-text-size", customSize);
  if (customSize) root.style.setProperty("--clarivox-text-size", `${size}px`);
  else root.style.removeProperty("--clarivox-text-size");
}

/** Loads the saved preferences once and reuses them until they change. */
export function loadPreferences(): Promise<Preferences> {
  if (cached) return Promise.resolve(cached);
  if (!pending) {
    pending = get<Preferences>("/api/profile/preferences")
      .then((saved) => {
        cached = saved;
        return saved;
      })
      .finally(() => {
        pending = null;
      });
  }
  return pending;
}

/** Stores the newly saved preferences and applies them immediately. */
export function setCachedPreferences(p: Preferences) {
  cached = p;
  applyAccessibility(p);
  window.dispatchEvent(new CustomEvent<Preferences>(PREFERENCES_EVENT, { detail: p }));
}

/** Returns the last loaded preferences, or null before they are loaded. Used by pages such as the coding editor. */
export function getCachedPreferences(): Preferences | null {
  return cached;
}

export function clearPreferences() {
  cached = null;
  pending = null;
}