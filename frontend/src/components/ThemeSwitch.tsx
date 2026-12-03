import { useState } from "react";
import { applyTheme, getTheme, type Theme } from "../theme";

const CHOICES: { value: Theme; label: string }[] = [
  { value: "dark", label: "Dark" },
  { value: "light", label: "Light" },
];

export default function ThemeSwitch() {
  const [theme, setTheme] = useState<Theme>(getTheme);

  function choose(next: Theme) {
    applyTheme(next);
    setTheme(next);
  }

  return (
    <section className="settings-preferences-card" style={{ gap: 12 }}>
      <div className="settings-preferences-heading">
        <div>
          <span className="settings-eyebrow">APPEARANCE</span>
          <h2>Background</h2>
        </div>
      </div>
      <p className="settings-preferences-notice">
        Choose a dark or light background. This applies to this browser and is saved here.
      </p>
      <div className="row" style={{ gap: 10 }}>
        {CHOICES.map((c) => (
          <button
            key={c.value}
            type="button"
            aria-pressed={theme === c.value}
            className={theme === c.value ? "btn btn-small btn-primary" : "btn btn-small"}
            onClick={() => choose(c.value)}
          >
            {c.label}
          </button>
        ))}
      </div>
    </section>
  );
}