import { useState } from "react";
import type { CSSProperties } from "react";

export type WelcomeMode = "new" | "returning";

const SEEN_KEY = "clarivox-welcome-seen";
const GREETED_KEY = "clarivox-greeted";

// Stored per browser. Storage can be blocked, so every read and write is guarded.
export function hasSeenWelcome(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === "1";
  } catch {
    return true;
  }
}

export function markWelcomeSeen() {
  try {
    localStorage.setItem(SEEN_KEY, "1");
  } catch {
    // storage blocked: the welcome may show again next time
  }
}

// The returning-user greeting shows once per browser session, not on every page change.
export function hasGreeted(): boolean {
  try {
    return sessionStorage.getItem(GREETED_KEY) === "1";
  } catch {
    return true;
  }
}

export function markGreeted() {
  try {
    sessionStorage.setItem(GREETED_KEY, "1");
  } catch {
    // storage blocked: the greeting may show again
  }
}

export function greetingForNow(date: Date = new Date()): string {
  const hour = date.getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

const SECTIONS: { name: string; text: string }[] = [
  { name: "Dashboard", text: "Your day at a glance: today's tasks, a suggested focus area, your streak and your progress." },
  { name: "Interview", text: "Text, voice or face mock interviews. You get feedback and a score after each session." },
  { name: "Questions", text: "Aptitude and reasoning questions for online assessments, each with an explanation." },
  { name: "Fundamentals", text: "Multiple-choice practice on DBMS, operating systems, computer networks, OOP and system design." },
  { name: "Coding", text: "Problems with a code editor. Your code runs against test cases, and solved problems stay locked." },
  { name: "Resume lab", text: "Check your resume, build it section by section, and get interview questions based on it." },
  { name: "Jobs", text: "Track your applications, match them against job descriptions, and see your pipeline." },
  { name: "Plan", text: "Daily tasks, plus weekly and monthly study plans." },
  { name: "Progress", text: "Scores and trends across interviews, coding and fundamentals, with weekly and monthly reviews." },
  { name: "Partners", text: "Practise with partners and see how you rank against them." },
  { name: "Settings", text: "Personalise interviews, coding, accessibility and the page you start on." },
];

const panelStyle: CSSProperties = {
  position: "fixed",
  zIndex: 60,
};

export default function Welcome({
  mode,
  onClose,
  onOpenPlan,
  needsName = false,
  onSaveName,
}: {
  mode: WelcomeMode;
  onClose: () => void;
  onOpenPlan: () => void;
  needsName?: boolean;
  onSaveName?: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [nameError, setNameError] = useState("");

  // Saves the name if one was typed, then closes. An empty field just closes.
  async function finish() {
    const trimmed = name.trim();
    if (needsName && onSaveName && trimmed) {
      setSaving(true);
      setNameError("");
      try {
        await onSaveName(trimmed);
      } catch (err) {
        setNameError(err instanceof Error ? err.message : "Could not save your name. Try again.");
        setSaving(false);
        return;
      }
      setSaving(false);
    }
    onClose();
  }

  if (mode === "returning") {
    return (
      <div
        role="status"
        className="card"
        style={{ ...panelStyle, right: 16, bottom: 16, width: "min(340px, calc(100% - 32px))", gap: 10 }}
      >
        <div className="label">{greetingForNow()}</div>
        <div className="h" style={{ fontSize: 18 }}>You're back. Let's complete our tasks.</div>
        <div className="muted" style={{ fontSize: 13, lineHeight: 1.5 }}>
          A few focused minutes today keeps your streak and your plan moving.
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <button className="btn btn-primary btn-small" onClick={onOpenPlan}>Open today's plan</button>
          <button className="btn btn-small" onClick={onClose}>Dismiss</button>
        </div>
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="welcome-title"
      style={{
        ...panelStyle,
        inset: 0,
        background: "rgba(0,0,0,0.6)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
    >
      <div
        className="card"
        style={{ width: "min(580px, 100%)", maxHeight: "88vh", overflowY: "auto", gap: 14 }}
      >
        <div className="label">Welcome</div>
        <h2 id="welcome-title" className="h" style={{ margin: 0, fontSize: 26 }}>Welcome to Clarivox</h2>
        {needsName && (
          <div style={{ display: "grid", gap: 6 }}>
            <label htmlFor="welcome-name" className="label">What should we call you?</label>
            <input
              id="welcome-name"
              className="input"
              value={name}
              maxLength={100}
              placeholder="Your name"
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") finish();
              }}
            />
            {nameError && <div className="error">{nameError}</div>}
          </div>
        )}
        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.65 }}>
          Clarivox helps you prepare for interviews at product companies. Practise interviews, coding,
          fundamentals and aptitude, improve your resume, track applications, and watch your progress over time.
          A few questions a day works better than one long session a week.
        </p>
        <div className="label">What each section does</div>
        <div style={{ display: "grid", gap: 10 }}>
          {SECTIONS.map((section) => (
            <div key={section.name} style={{ display: "grid", gridTemplateColumns: "130px 1fr", gap: 10, fontSize: 13, lineHeight: 1.5 }}>
              <strong>{section.name}</strong>
              <span className="muted">{section.text}</span>
            </div>
          ))}
        </div>
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button className="btn btn-primary" onClick={finish} disabled={saving}>
            {saving ? "Saving..." : "Get started"}
          </button>
        </div>
      </div>
    </div>
  );
}