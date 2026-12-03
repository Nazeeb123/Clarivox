import { useEffect, useState } from "react";

const TIPS = [
  "The AI runs on your own computer, so it can take a moment.",
  "Clear answers with one real example score the highest.",
  "The first answer is slowest while the model loads. Later ones are faster.",
  "Good answers say what you did, why you did it, and what changed.",
];

// Shows the AI is working: a timer and a tip that changes, so a wait never looks frozen.
export default function AIWait({ label = "The AI is working" }: { label?: string }) {
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  const tip = TIPS[Math.floor(seconds / 6) % TIPS.length];

  return (
    <div className="notice" role="status" aria-live="polite" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ fontWeight: 600 }}>{label}... {seconds}s</div>
      <div className="muted" style={{ fontSize: 13 }}>{tip}</div>
    </div>
  );
}