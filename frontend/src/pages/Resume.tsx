import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { errorMessage, get, post, upload } from "../api";
import { Heading } from "../components/Shell";
import ResumeBuilder from "./ResumeBuilder";

const SECTIONS: { name: string; pattern: RegExp }[] = [
  { name: "Education", pattern: /\beducation\b/i },
  { name: "Projects", pattern: /\bprojects?\b/i },
  { name: "Skills", pattern: /\bskills?\b/i },
  { name: "Experience", pattern: /\b(experience|internships?)\b/i },
];

// Simple checks on the text itself (no AI), so they work even when the model is off.
function checkResume(text: string) {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  const bullets = lines.filter((l) => /^[-•*]/.test(l));
  const withNumbers = bullets.filter((l) => /\d/.test(l));
  const sections = SECTIONS.map((s) => ({
    name: s.name,
    found: lines.some((l) => l.length < 60 && s.pattern.test(l)),
  }));

  const tips: string[] = [];
  for (const s of sections) {
    if (!s.found) tips.push(`Add a ${s.name} section.`);
  }
  if (words > 0 && words < 150) {
    tips.push("The resume is short. Add projects with what you built and the tools you used.");
  }
  if (words > 800) tips.push("It's long for a fresh graduate. Aim for one page.");
  if (bullets.length > 0 && withNumbers.length / bullets.length < 0.5) {
    tips.push(
      `Only ${withNumbers.length} of ${bullets.length} bullets have a number. Add a result: a count, a percentage or a time saved.`,
    );
  }
  return { words, bullets: bullets.length, sections, tips };
}

const STEPS = [
  "Upload or paste your resume",
  "Fix what the check flags",
  "Practise the questions it generates",
];

export default function Resume() {
  const [tab, setTab] = useState<"check" | "builder">("check");
  const [text, setText] = useState("");
  const [savedText, setSavedText] = useState("");
  const [chunks, setChunks] = useState(0);
  const [topics, setTopics] = useState<string[]>([]);
  const [topic, setTopic] = useState("");
  const [questions, setQuestions] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  const report = useMemo(() => checkResume(text), [text]);
  const dirty = text !== savedText;
  const canSave = busy === "" && dirty && text.trim().length >= 20;
  const verdict = report.tips.length === 0 ? "Strong start" : report.tips.length <= 2 ? "Almost there" : "Needs work";
  const status = dirty
    ? "Unsaved changes"
    : chunks > 0
      ? "Saved to your coach"
      : "Not saved yet";

  useEffect(() => {
    get<{ chunks: number; text: string }>("/api/resume")
      .then((r) => {
        setChunks(r.chunks);
        setText(r.text);
        setSavedText(r.text);
      })
      .catch(() => {});
    get<string[]>("/api/topics")
      .then((list) => {
        setTopics(list);
        if (list.length) setTopic(list[0]);
      })
      .catch(() => {});
  }, []);

  async function reloadSaved() {
    const saved = await get<{ chunks: number; text: string }>("/api/resume");
    setChunks(saved.chunks);
    setText(saved.text);
    setSavedText(saved.text);
  }

  async function uploadPdf(file: File) {
    setBusy("pdf");
    setError("");
    setNotice("");
    try {
      const form = new FormData();
      form.append("file", file, file.name);
      const r = await upload<{ chunks: number; characters: number }>("/api/resume/pdf", form);
      await reloadSaved();
      setNotice(`Read ${r.characters} characters from ${file.name} and saved it. Check the review on the right.`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }

  async function loadTextFile(file: File) {
    setError("");
    try {
      setText(await file.text());
      setNotice(`Loaded ${file.name}. Check the review, then save.`);
    } catch {
      setError("Could not read that file. Try copying the text and pasting it below.");
    }
  }

  function onFilePicked(file: File | undefined) {
    if (!file) return;
    if (/\.pdf$/i.test(file.name)) void uploadPdf(file);
    else if (/\.(txt|md)$/i.test(file.name)) void loadTextFile(file);
    else setError("Upload a PDF, .txt or .md file. For Word files, copy the text and paste it below.");
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy("save");
    setError("");
    setNotice("");
    try {
      const r = await post<{ chunks: number }>("/api/resume", { text });
      setChunks(r.chunks);
      setSavedText(text);
      setNotice("Resume saved. Your coach can now ask questions based on it.");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }

  async function makeQuestions() {
    setBusy("questions");
    setError("");
    setQuestions([]);
    try {
      const r = await post<{ questions: string[] }>("/api/resume/questions", { topic });
      setQuestions(r.questions);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }

  const uploadButton = (
    <label className="btn btn-small" style={{ cursor: busy === "pdf" ? "wait" : "pointer" }}>
      {busy === "pdf" ? "Reading PDF..." : "Upload PDF, .txt or .md"}
      <input
        type="file"
        accept=".pdf,.txt,.md"
        hidden
        disabled={busy === "pdf"}
        onChange={(e) => {
          onFilePicked(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </label>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
      <Heading label="Resume lab" title="Make your resume strong, then defend it" />

      <div className="row wrap" style={{ gap: 10 }} aria-label="How this works">
        {STEPS.map((step, i) => (
          <span key={step} className="chip" style={{ cursor: "default" }}>
            {i + 1}. {step}
          </span>
        ))}
      </div>

      {error && <div className="error">{error}</div>}
      {notice && <div className="notice">{notice}</div>}

      <div className="chips">
        <button className={`chip ${tab === "check" ? "on" : ""}`} onClick={() => setTab("check")}>
          Upload and check
        </button>
        <button className={`chip ${tab === "builder" ? "on" : ""}`} onClick={() => setTab("builder")}>
          Resume builder
        </button>
      </div>

      {tab === "builder" ? (
        <ResumeBuilder />
      ) : (
        <div className="bento">
          <form className="card span-2" onSubmit={save} style={{ gap: 12 }}>
            <div className="row row-between wrap">
              <span className="label">Your resume</span>
              <span className="muted" style={{ fontSize: 12 }}>{status}</span>
            </div>

            <div className="row wrap" style={{ gap: 10, alignItems: "center" }}>
              {uploadButton}
              <span className="muted" style={{ fontSize: 13 }}>
                Word file? Copy the text and paste it below.
              </span>
            </div>

            <textarea
              className="textarea"
              style={{ minHeight: 280 }}
              placeholder="Paste your resume or project bullets. One achievement per line works best."
              value={text}
              onChange={(e) => setText(e.target.value)}
            />

            <div className="row row-between wrap" style={{ alignItems: "center" }}>
              <span className="muted" style={{ fontSize: 12 }}>
                {text.trim().length < 20
                  ? "Add a little more text to save."
                  : "Saving replaces your saved resume."}
              </span>
              <button className="btn btn-primary" type="submit" disabled={!canSave}>
                {busy === "save" ? "Saving..." : "Save resume"}
              </button>
            </div>
          </form>

          <section className="card" style={{ gap: 12 }}>
            <div className="row row-between wrap">
              <span className="label">Resume check</span>
              {text.trim() !== "" && <span className="chip on">{verdict}</span>}
            </div>
            {text.trim() === "" ? (
              <div className="muted" style={{ fontSize: 14 }}>
                Upload or paste your resume to see what to fix.
              </div>
            ) : (
              <>
                <div className="muted" style={{ fontSize: 13 }}>
                  {report.words} words · {report.bullets} bullet point(s)
                </div>
                <div className="chips">
                  {report.sections.map((s) => (
                    <span
                      key={s.name}
                      className="chip"
                      style={{
                        cursor: "default",
                        color: s.found ? "var(--good)" : "var(--bad)",
                        borderColor: s.found ? "var(--good)" : "var(--bad-strong)",
                      }}
                    >
                      {s.found ? "✓" : "✗"} {s.name}
                    </span>
                  ))}
                </div>
                {report.tips.length === 0 ? (
                  <div className="notice">Looks solid. Next, check that you can defend each line.</div>
                ) : (
                  <>
                    <div className="label">To fix</div>
                    <ol style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 8, fontSize: 14, lineHeight: 1.6 }}>
                      {report.tips.map((tip, i) => (
                        <li key={i}>{tip}</li>
                      ))}
                    </ol>
                  </>
                )}
              </>
            )}
          </section>

          <section className="card card-coral span-2" style={{ gap: 12 }}>
            <div className="label">Practise questions from your resume</div>
            <div className="muted" style={{ fontSize: 13 }}>
              Pick a topic. Your coach finds the parts of your resume that match it and asks you about them.
            </div>

            {topics.length === 0 || chunks === 0 ? (
              <div className="muted" style={{ fontSize: 13 }}>
                {chunks === 0 ? "Save your resume first, then pick a topic here." : "No topics are available yet."}
              </div>
            ) : (
              <div className="row wrap" style={{ gap: 10, alignItems: "center" }}>
                <select
                  className="select"
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  aria-label="Topic"
                  style={{ maxWidth: 280 }}
                >
                  {topics.map((item) => (
                    <option key={item} value={item}>{item}</option>
                  ))}
                </select>
                <button
                  className="btn btn-primary"
                  onClick={makeQuestions}
                  disabled={busy !== "" || !topic}
                >
                  {busy === "questions" ? "Asking..." : "Ask me questions"}
                </button>
              </div>
            )}

            {questions.length > 0 && (
              <ol style={{ margin: 0, paddingLeft: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 10 }}>
                {questions.map((q, i) => (
                  <li key={i} className="card" style={{ padding: 14, fontSize: 14, lineHeight: 1.55 }}>
                    <span className="muted" style={{ fontSize: 12 }}>Question {i + 1}</span>
                    <div>{q}</div>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
      )}
    </div>
  );
}