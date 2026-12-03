import { useEffect, useRef, useState } from "react";
import { errorMessage, post } from "../api";
import { getCachedPreferences, loadPreferences, type Preferences } from "../preferences";
import type { Turn } from "./Feedback";

// Messages sent by the Skip and Hint buttons. They are not counted as answers.
const SKIP_TEXT = "I'd like to skip this question.";
const HINT_TEXT = "Can you give me a hint for this question?";

function formatTime(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function countAnswers(turns: Turn[]): number {
  return turns.filter((t) => t.role === "user" && t.content !== SKIP_TEXT && t.content !== HINT_TEXT).length;
}

export default function TextChat({
  topics,
  useResume,
  onFinish,
}: {
  topics: string[];
  useResume: boolean;
  onFinish: (turns: Turn[]) => void;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [prefs, setPrefs] = useState<Preferences>(() => getCachedPreferences() ?? ({} as Preferences));
  const [startedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const [ended, setEnded] = useState(false);
  const started = useRef(false);
  const turnsRef = useRef<Turn[]>([]);
  const endedRef = useRef(false);

  const timerOn = prefs.interview_timer_enabled !== false;
  const durationSeconds = Number(prefs.interview_duration_minutes ?? 30) * 60;
  const remaining = timerOn ? Math.max(0, durationSeconds - Math.floor((now - startedAt) / 1000)) : null;
  const questionLimit = Number(prefs.questions_per_interview ?? 0);
  const answered = countAnswers(turns);
  const skipOn = prefs.allow_question_skipping !== false;
  const hintsOn = prefs.hints_enabled !== false;

  function setTurnList(list: Turn[]) {
    turnsRef.current = list;
    setTurns(list);
  }

  // Ends the interview once, handing the conversation to the feedback screen.
  function finishOnce(final: Turn[]) {
    if (endedRef.current) return;
    endedRef.current = true;
    setEnded(true);
    onFinish(final);
  }

  // Asks the interviewer for the next reply. Returns the updated conversation, or null if the request failed.
  async function ask(next: Turn[], sendPrefs: Preferences): Promise<Turn[] | null> {
    setBusy(true);
    setError("");
    try {
      const r = await post<{ reply: string }>("/api/interview/text", {
        topics,
        use_resume: useResume,
        messages: next,
        preferences: sendPrefs,
      });
      const updated: Turn[] = [...next, { role: "assistant", content: r.reply }];
      setTurnList(updated);
      return updated;
    } catch (err) {
      setError(errorMessage(err));
      setTurnList(next);
      return null;
    } finally {
      setBusy(false);
    }
  }

  // The interviewer opens with the first question. Settings load first so the first request uses them.
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    loadPreferences()
      .catch(() => getCachedPreferences() ?? ({} as Preferences))
      .then((saved) => {
        setPrefs(saved);
        return ask([], saved);
      });
    // Runs once when the interview starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!timerOn) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [timerOn]);

  // The time limit ends the interview when the timer is on.
  useEffect(() => {
    if (remaining === 0) finishOnce(turnsRef.current);
    // finishOnce is stable enough here: it only reads refs and the latest onFinish.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remaining]);

  async function sendText(text: string) {
    if (!text || busy || endedRef.current) return;
    const next: Turn[] = [...turnsRef.current, { role: "user", content: text }];
    setTurnList(next);
    const updated = await ask(next, prefs);
    if (!updated) return;
    // Reaching the question limit ends the interview after the interviewer's reply to the last answer.
    if (questionLimit > 0 && countAnswers(updated) >= questionLimit) {
      finishOnce(updated);
    }
  }

  async function send() {
    const text = draft.trim();
    if (!text) return;
    setDraft("");
    await sendText(text);
  }

  const inputDisabled = busy || ended;

  return (
    <div className="card" style={{ maxWidth: 720, display: "flex", flexDirection: "column", gap: 12 }}>
      {(remaining !== null || questionLimit > 0) && (
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          {remaining !== null && (
            <span className="chip" style={{ cursor: "default" }}>
              {remaining === 0 ? "Time's up" : `${formatTime(remaining)} left`}
            </span>
          )}
          {questionLimit > 0 && (
            <span className="chip" style={{ cursor: "default" }}>
              {answered}/{questionLimit} answers
            </span>
          )}
        </div>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: 10, flex: 1, height: 640, maxHeight: "70vh", overflowY: "auto" }}>
        {turns.map((t, i) => (
          <div
            key={i}
            style={{
              alignSelf: t.role === "user" ? "flex-end" : "flex-start",
              maxWidth: "85%",
              background: t.role === "user" ? "var(--msg-user-bg)" : "var(--msg-ai-bg)",
              color: t.role === "user" ? "var(--msg-user-fg)" : "var(--msg-ai-fg)",
              border: `1px solid ${t.role === "user" ? "var(--msg-user-border)" : "var(--msg-ai-border)"}`,
              borderRadius: 12,
              padding: "10px 14px",
              fontSize: 14,
              lineHeight: 1.6,
              whiteSpace: "pre-wrap",
            }}
          >
            <div className="muted" style={{ fontSize: 11, marginBottom: 4 }}>
              {t.role === "user" ? "You" : "Interviewer"}
            </div>
            {t.content}
          </div>
        ))}
        {busy && <div className="muted" style={{ fontSize: 13 }}>Interviewer is typing...</div>}
      </div>
      {error && <div className="error">{error}</div>}
      <textarea
        className="input"
        rows={3}
        placeholder="Type your answer. Press Send, or Ctrl+Enter."
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) send();
        }}
        disabled={inputDisabled}
      />
      <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
        <button className="btn btn-primary" onClick={send} disabled={inputDisabled || !draft.trim()}>Send</button>
        {skipOn && (
          <button className="btn" onClick={() => sendText(SKIP_TEXT)} disabled={inputDisabled || turns.length === 0}>
            Skip question
          </button>
        )}
        {hintsOn && (
          <button className="btn" onClick={() => sendText(HINT_TEXT)} disabled={inputDisabled || turns.length === 0}>
            Hint
          </button>
        )}
        <button
          className="btn"
          onClick={() => finishOnce(turnsRef.current)}
          disabled={busy || ended || turns.length === 0}
        >
          End interview
        </button>
      </div>
    </div>
  );
}