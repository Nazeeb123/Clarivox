import { useEffect, useState } from "react";
import { errorMessage, post } from "../api";

export type Turn = { role: "user" | "assistant"; content: string };

type Result = { score: number; summary: string; strengths: string[]; improvements: string[] };

export default function Feedback({
  label,
  topics,
  useResume,
  transcript,
  onClose,
}: {
  label: string;
  topics: string[];
  useResume: boolean;
  transcript: Turn[];
  onClose: () => void;
}) {
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 60_000);
    post<Result>("/api/interview/feedback", { topics, use_resume: useResume, transcript }, controller.signal)
      .then((value) => {
        if (active) setResult(value);
      })
      .catch((err) => {
        if (active) setError(errorMessage(err));
      })
      .finally(() => window.clearTimeout(timeout));
    return () => {
      active = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
    // Scores once when the interview ends, or again after a retry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  return (
    <div className="card" style={{ maxWidth: 640, display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="label">{label} interview feedback</div>
      {!result && !error && <div className="muted">Scoring your interview...</div>}
      {error && <div className="error">{error}</div>}
      {result && (
        <>
          <div className="big-num">
            {result.score}
            <span style={{ fontSize: 22, color: "var(--muted)" }}>/10</span>
          </div>
          <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6 }}>{result.summary}</p>
          {result.strengths.length > 0 && (
            <div>
              <div className="label">Strengths</div>
              <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 14, lineHeight: 1.6 }}>
                {result.strengths.map((s, i) => <li key={i}>{s}</li>)}
              </ul>
            </div>
          )}
          {result.improvements.length > 0 && (
            <div>
              <div className="label">To improve</div>
              <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 14, lineHeight: 1.6 }}>
                {result.improvements.map((s, i) => <li key={i}>{s}</li>)}
              </ul>
            </div>
          )}
        </>
      )}
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        {error && !result && (
          <button
            className="btn"
            onClick={() => {
              setResult(null);
              setError("");
              setAttempt((value) => value + 1);
            }}
          >
            Try scoring again
          </button>
        )}
        <button className="btn btn-primary" onClick={onClose}>Back to interviews</button>
      </div>
    </div>
  );
}