import { useEffect, useState } from "react";
import { get } from "../api";
import Feedback, { type Turn } from "../components/Feedback";
import TextChat from "../components/TextChat";
import LiveSession from "./LiveInterview";

export type InterviewMode = "text" | "voice" | "face";

const MODES: { id: InterviewMode; label: string; hint: string }[] = [
  { id: "text", label: "Text", hint: "Type your answers. The interviewer gives feedback and the ideal answer after each one." },
  { id: "voice", label: "Voice", hint: "Talk out loud. The interviewer asks and answers you back." },
  { id: "face", label: "Face", hint: "Voice with your camera on. The app alerts you when you look away from the camera." },
];

const MODE_LABEL: Record<InterviewMode, string> = { text: "Text", voice: "Voice", face: "Face" };
const MAX_TOPICS = 5;

type View = "setup" | "session" | "feedback";

export default function Interview({
  initialMode = "text",
  initialTopics = [],
}: {
  initialMode?: InterviewMode;
  initialTopics?: string[];
}) {
  const [mode, setMode] = useState<InterviewMode>(initialMode);
  const [source, setSource] = useState<"topics" | "resume">("topics");
  const [topics, setTopics] = useState<string[]>(initialTopics.slice(0, MAX_TOPICS));
  const [catalog, setCatalog] = useState<string[]>([]);
  const [custom, setCustom] = useState("");
  const [view, setView] = useState<View>("setup");
  const [transcript, setTranscript] = useState<Turn[]>([]);

  useEffect(() => {
    get<string[]>("/api/topics").then(setCatalog).catch(() => {});
  }, []);

  const useResume = source === "resume";
  const canStart = useResume || topics.length > 0;
  const scopeLabel = useResume ? "your resume" : topics.join(", ");

  function addTopic(name: string) {
    const clean = name.trim().slice(0, 60);
    if (!clean) return;
    setTopics((list) => {
      if (list.includes(clean) || list.length >= MAX_TOPICS) return list;
      return [...list, clean];
    });
  }

  function toggleTopic(name: string) {
    setTopics((list) => (list.includes(name) ? list.filter((t) => t !== name) : list.length >= MAX_TOPICS ? list : [...list, name]));
  }

  function endSession(turns: Turn[]) {
    setTranscript(turns);
    setView("feedback");
  }

  if (view === "session") {
    return (
      <div className="interview-workspace">
        <section className="card interview-setup">
          <div><div className="label">Interview</div><h2 className="h" style={{ margin: "6px 0 0" }}>Choose how you want to practise</h2></div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 12 }}>
            {MODES.map((item) => {
              const selected = mode === item.id;
              const tone = item.id === "voice" ? "card-teal" : item.id === "face" ? "card-sky" : "";
              return <button key={item.id} type="button" className={`card ${tone} card-clickable`} onClick={() => setMode(item.id)} style={{ textAlign: "left", display: "flex", flexDirection: "column", gap: 10, minHeight: 150, cursor: "pointer", outline: selected ? "2px solid var(--sky)" : "none", outlineOffset: 2, font: "inherit", color: "inherit" }}><div className="label">{item.label} interview</div><div style={{ fontSize: 14, lineHeight: 1.55 }}>{item.hint}</div><div style={{ marginTop: "auto", fontSize: 12, color: selected ? "var(--sky)" : "var(--muted)" }}>{selected ? "Selected" : "Choose"}</div></button>;
            })}
          </div>
          <div><button className="btn btn-primary btn-lg" onClick={() => setView("session")}>Start {MODE_LABEL[mode].toLowerCase()} interview</button></div>
          <div className="label">What should the interview cover?</div>
          <div className="chips"><button className={`chip ${source === "topics" ? "on" : ""}`} onClick={() => setSource("topics")}>Topics</button><button className={`chip ${source === "resume" ? "on" : ""}`} onClick={() => setSource("resume")}>My resume</button></div>
          {source === "resume" ? <p className="muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.6 }}>The interviewer asks about the resume you uploaded in the Resume lab and your profile.</p> : <><div className="muted" style={{ fontSize: 13 }}>Pick up to {MAX_TOPICS} topics ({topics.length} chosen)</div><div className="chips">{catalog.map((topic) => <button key={topic} className={`chip ${topics.includes(topic) ? "on" : ""}`} onClick={() => toggleTopic(topic)}>{topic}</button>)}{topics.filter((topic) => !catalog.includes(topic)).map((topic) => <button key={topic} className="chip on" onClick={() => toggleTopic(topic)}>{topic} ×</button>)}</div><div className="row" style={{ gap: 8 }}><input className="input" placeholder="Other topic, e.g. Computer Networks" value={custom} maxLength={60} onChange={(event) => setCustom(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { addTopic(custom); setCustom(""); } }} /><button className="btn btn-small" onClick={() => { addTopic(custom); setCustom(""); }}>Add</button></div></>}
        </section>
        <section className="interview-stage">
        <div className="row row-between" style={{ maxWidth: 720 }}>
          <span className="label">{MODE_LABEL[mode]} interview · {scopeLabel}</span>
          <button className="btn btn-small" onClick={() => setView("setup")}>Leave without feedback</button>
        </div>
        {mode === "text" ? (
          <TextChat topics={topics} useResume={useResume} onFinish={endSession} />
        ) : (
          <LiveSession mode={mode} topics={topics} useResume={useResume} onFinish={endSession} />
        )}
        </section>
      </div>
    );
  }

  if (view === "feedback") {
    return (
      <Feedback
        label={MODE_LABEL[mode]}
        topics={topics}
        useResume={useResume}
        transcript={transcript}
        onClose={() => setView("setup")}
      />
    );
  }

  return (
    <div className="interview-workspace">
      <section className="card interview-setup">
      <div>
        <div className="label">Interview</div>
        <h2 className="h" style={{ margin: "6px 0 0" }}>Choose how you want to practise</h2>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 12 }}>
        {MODES.map((m) => {
          const selected = mode === m.id;
          const tone = m.id === "voice" ? "card-teal" : m.id === "face" ? "card-sky" : "";
          return (
            <button
              key={m.id}
              type="button"
              className={`card ${tone} card-clickable`}
              onClick={() => setMode(m.id)}
              style={{
                textAlign: "left",
                display: "flex",
                flexDirection: "column",
                gap: 10,
                minHeight: 150,
                cursor: "pointer",
                outline: selected ? "2px solid var(--sky)" : "none",
                outlineOffset: 2,
                font: "inherit",
                color: "inherit",
              }}
            >
              <div className="label">{m.label} interview</div>
              <div style={{ fontSize: 14, lineHeight: 1.55 }}>{m.hint}</div>
              <div style={{ marginTop: "auto", fontSize: 12, color: selected ? "var(--sky)" : "var(--muted)" }}>
                {selected ? "Selected" : "Choose"}
              </div>
            </button>
          );
        })}
      </div>

      <div>
        <button className="btn btn-primary btn-lg" disabled={!canStart} onClick={() => { setTranscript([]); setView("session"); }}>
          Start {MODE_LABEL[mode].toLowerCase()} interview
        </button>
      </div>

      <div className="label">What should the interview cover?</div>
      <div className="chips">
        <button className={`chip ${source === "topics" ? "on" : ""}`} onClick={() => setSource("topics")}>Topics</button>
        <button className={`chip ${source === "resume" ? "on" : ""}`} onClick={() => setSource("resume")}>My resume</button>
      </div>

      {source === "resume" && (
        <p className="muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.6 }}>
          The interviewer asks about the resume you uploaded in the Resume lab and your profile.
        </p>
      )}

      {source === "topics" && (
        <>
          <div className="muted" style={{ fontSize: 13 }}>Pick up to {MAX_TOPICS} topics ({topics.length} chosen)</div>
          <div className="chips">
            {catalog.map((t) => (
              <button key={t} className={`chip ${topics.includes(t) ? "on" : ""}`} onClick={() => toggleTopic(t)}>
                {t}
              </button>
            ))}
            {topics
              .filter((t) => !catalog.includes(t))
              .map((t) => (
                <button key={t} className="chip on" onClick={() => toggleTopic(t)}>{t} ✕</button>
              ))}
          </div>
          <div className="row" style={{ gap: 8 }}>
            <input
              className="input"
              placeholder="Other topic, e.g. Computer Networks"
              value={custom}
              maxLength={60}
              onChange={(e) => setCustom(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  addTopic(custom);
                  setCustom("");
                }
              }}
            />
            <button
              className="btn btn-small"
              onClick={() => {
                addTopic(custom);
                setCustom("");
              }}
            >
              Add
            </button>
          </div>
        </>
      )}

      </section>
      <aside className="card card-sky interview-preview">
        <div className="label">Interview preview</div>
        <h2 className="h" style={{ margin: 0, fontSize: 28 }}>Your interview will appear here</h2>
        <p className="muted" style={{ margin: 0, lineHeight: 1.65 }}>
          Pick your interview type and coverage on the left, then start when you are ready.
        </p>
        <div className="card" style={{ padding: 16, marginTop: "auto" }}>
          <div className="label">Selected interview</div>
          <div style={{ fontSize: 18, fontWeight: 600 }}>{MODE_LABEL[mode]} interview</div>
          <div className="muted" style={{ fontSize: 13 }}>{useResume ? "Based on your resume" : topics.length ? topics.join(", ") : "Choose one or more topics"}</div>
        </div>
        <div className="card" style={{ padding: 16 }}>
          <div className="label">Before you begin</div>
          <div style={{ fontSize: 13, lineHeight: 1.8 }}>• Answer as if you are in a real interview.<br />• Give a short example where it helps.<br />• Take a moment to think before replying.</div>
        </div>
        <div className="card" style={{ padding: 16 }}>
          <div className="label">Practice goal</div>
          <div className="muted" style={{ fontSize: 13, lineHeight: 1.65 }}>Aim to complete three questions. You can end the interview whenever you are ready for feedback.</div>
        </div>
        <div className="notice">The interviewer will ask one question at a time and respond to every answer.</div>
      </aside>
    </div>
  );
}
