import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ApiError, errorMessage, get, post, upload } from "../api";
import AIWait from "../components/AIWait";

type Question = { id: string; topic: string; text: string };
type Result = { id: number; answer: string; score: number; feedback: string; follow_up: string };

// A short, honest reaction to the score, so the user knows what to do next.
function nudge(score: number): string {
  if (score >= 8) return "Strong answer. Try the next question to keep the momentum.";
  if (score >= 5) return "Good start. Next time, add one concrete example with a result.";
  return "Good effort. Your next answer will be stronger. Try recording it aloud once.";
}

function wordHint(words: number): string {
  if (words === 0) return "Aim for 60 to 120 words, with one real example.";
  if (words < 40) return "A bit short. Add an example.";
  if (words > 220) return "Long. Try to get to the point sooner.";
  return "Good length.";
}

function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export default function Session({ topic, onExit }: { topic: string; onExit: () => void }) {
  const [sessionId, setSessionId] = useState<number | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [answer, setAnswer] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [scores, setScores] = useState<number[]>([]);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [finished, setFinished] = useState(false);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  // How many questions this topic has in total, for the "Question 2 of 7" counter.
  useEffect(() => {
    get<Question[]>(`/api/questions?topic=${encodeURIComponent(topic)}`)
      .then((list) => setTotal(list.length))
      .catch(() => {});
  }, [topic]);

  // Recording timer: counts while the microphone is on.
  useEffect(() => {
    if (!recording) return;
    setSeconds(0);
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [recording]);

  async function loadNext(id: number) {
    setResult(null);
    setAnswer("");
    setError("");
    try {
      setQuestion(await get<Question>(`/api/sessions/${id}/next-question`));
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setFinished(true);
        setQuestion(null);
      } else {
        setError(errorMessage(err));
      }
    }
  }

  // Starts a fresh session on this topic. Also used by "Practise again".
  async function startSession() {
    setError("");
    setFinished(false);
    setScores([]);
    try {
      const s = await post<{ id: number }>("/api/sessions", { topic });
      setSessionId(s.id);
      await loadNext(s.id);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  useEffect(() => {
    void startSession();
    // Runs once per topic (the page is re-mounted with a new key when the topic changes).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topic]);

  function recordScore(r: Result) {
    setResult(r);
    setScores((s) => [...s, r.score]);
  }

  async function submitTyped(e: FormEvent) {
    e.preventDefault();
    if (sessionId === null || question === null || !answer.trim()) return;
    setBusy(true);
    setError("");
    try {
      const r = await post<Result>(`/api/sessions/${sessionId}/answers`, {
        question_id: question.id,
        answer,
      });
      recordScore(r);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function sendVoice(blob: Blob) {
    if (sessionId === null || question === null) return;
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.append("question_id", question.id);
      form.append("audio", blob, "answer.webm");
      const r = await upload<Result>(`/api/sessions/${sessionId}/voice-answer`, form);
      recordScore(r);
      setAnswer(r.answer);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function toggleRecording() {
    if (recording) {
      recorderRef.current?.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        void sendVoice(blob);
      };
      recorder.start();
      recorderRef.current = recorder;
      setRecording(true);
    } catch {
      setError("Microphone access was blocked. Allow it in your browser settings and try again.");
    }
  }

  const words = answer.trim() ? answer.trim().split(/\s+/).length : 0;
  const answered = scores.length;
  const percent = total ? Math.min(100, Math.round((answered / total) * 100)) : 0;
  const average = answered ? (scores.reduce((a, b) => a + b, 0) / answered).toFixed(1) : "0";

  return (
    <div className="card" style={{ padding: 0, flex: 1, minHeight: 0, borderRadius: 26, overflow: "hidden" }}>
      <div className="split">
        <section>
          <div className="row row-between wrap">
            <span className="label">{topic} practice</span>
            <button className="btn btn-small" onClick={onExit}>Back to dashboard</button>
          </div>

          {total > 0 && !finished && (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div className="muted" style={{ fontSize: 13 }}>
                Question {Math.min(answered + 1, total)} of {total}
              </div>
              <div className="bar"><span style={{ width: `${percent}%` }} /></div>
            </div>
          )}

          {error && <div className="error">{error}</div>}

          {finished && (
            <div className="card" style={{ gap: 12 }}>
              <div className="label">Session complete</div>
              <div className="h" style={{ fontSize: 26 }}>
                {answered
                  ? `You answered ${answered} in ${topic}. Average ${average}/10.`
                  : `You've answered every question in ${topic}.`}
              </div>
              {answered > 0 && (
                <div className="muted" style={{ fontSize: 14 }}>Your scores: {scores.join(", ")}</div>
              )}
              <div className="muted">Practise again to lift your average, or pick another topic.</div>
              <div className="row wrap">
                <button className="btn btn-primary" onClick={startSession}>Practise again</button>
                <button className="btn" onClick={onExit}>Back to dashboard</button>
              </div>
            </div>
          )}

          {!finished && !question && !error && <div className="muted">Loading question...</div>}

          {question && (
            <>
              <div className="label">Question</div>
              <h1 className="h" style={{ margin: 0, fontSize: 30, lineHeight: 1.2 }}>{question.text}</h1>

              <form onSubmit={submitTyped} style={{ display: "flex", flexDirection: "column", gap: 14, flex: 1 }}>
                <textarea
                  className="textarea"
                  aria-label="Your answer"
                  placeholder="Type your answer as you would say it in the interview, or record it below. Ctrl+Enter submits."
                  value={answer}
                  onChange={(e) => setAnswer(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                      e.preventDefault();
                      e.currentTarget.form?.requestSubmit();
                    }
                  }}
                  disabled={result !== null || busy}
                />
                <div className="row row-between wrap">
                  <span className="muted" style={{ fontSize: 13 }}>
                    {words} words · {wordHint(words)}
                  </span>
                  {result === null ? (
                    <div className="row wrap">
                      <button className="btn" type="button" onClick={toggleRecording} disabled={busy}>
                        {recording ? `Stop (${clock(seconds)})` : "Record answer"}
                      </button>
                      <button className="btn btn-primary" type="submit" disabled={busy || !answer.trim()}>
                        {busy ? "Scoring..." : "Submit answer"}
                      </button>
                    </div>
                  ) : (
                    <button
                      className="btn btn-primary"
                      type="button"
                      onClick={() => sessionId !== null && loadNext(sessionId)}
                    >
                      Next question
                    </button>
                  )}
                </div>
              </form>
            </>
          )}
        </section>

        <aside>
          <div className="label">Feedback</div>
          {busy && <AIWait label="Scoring your answer" />}
          {result === null && !busy && (
            <div className="muted">Your score and feedback appear here after you submit or record an answer.</div>
          )}
          {result && (
            <>
              <div className="card card-sky">
                <div className="label" style={{ color: "var(--sky)" }}>Score</div>
                <div className="h" style={{ fontSize: 44 }}>{result.score}/10</div>
              </div>
              <div style={{ fontSize: 14, lineHeight: 1.7, color: "var(--fg-soft)" }}>{result.feedback}</div>
              {result.follow_up && (
                <div style={{ fontSize: 14, lineHeight: 1.7, color: "var(--muted)" }}>
                  Follow-up they would ask: <em>{result.follow_up}</em>
                </div>
              )}
              <div className="notice">{nudge(result.score)}</div>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}