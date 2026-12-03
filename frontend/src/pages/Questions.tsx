
import { useEffect, useMemo, useState } from "react";
import type { CSSProperties } from "react";
import { errorMessage, get, post } from "../api";
import { Heading } from "../components/Shell";
import { usePracticeSummary } from "../components/PracticeSummary";
import ProgressRing from "../components/ProgressRing";

export type Section = string;

type Item = {
  id: string;
  section: Section;
  topic: string;
  question: string;
  options: string[];
  tests: string[];
};

type ListResponse = { count: number; topics: string[]; items: Item[] };
type Answer = { correct: boolean; answer: number; explanation: string };
type AttemptResponse = Answer & { solved: boolean; locked: boolean };
type StatusEntry = {
  solved: boolean;
  locked: boolean;
  wrong: boolean;
  choice: number | null;
  answer: number;
  explanation: string;
};
type StatusMap = Record<string, StatusEntry>;

export type SectionInfo = { id: string; label: string; hint: string; count: number };
export type QuestionConfig = {
  label: string;
  heading: string;
  kicker: string;
  ringKey: "oa" | "fundamentals";
  ringTitle: string;
  defaultSection: string;
  sections: SectionInfo[];
  intro: Record<string, string>;
};

export const APTITUDE_CONFIG: QuestionConfig = {
  label: "Online assessment",
  heading: "Aptitude and reasoning",
  kicker: "Before your OA round",
  ringKey: "oa",
  ringTitle: "Aptitude and reasoning",
  defaultSection: "aptitude",
  sections: [
    { id: "aptitude", label: "Aptitude", hint: "Numbers: percentages, profit, time and work, averages, ratios", count: 300 },
    { id: "reasoning", label: "Reasoning", hint: "Logic: number series, coding-decoding, blood relations, directions", count: 300 },
  ],
  intro: {
    aptitude: "Most online assessments start with quick numbers: percentages, time and work, averages and ratios. Aim for 15 questions a day, time yourself, and read the explanation even when you get the answer right. Speed matters as much as accuracy.",
    reasoning: "Reasoning questions reward a clear method, not memory. For each series, find the step first, then check it against every term. For blood relations and directions, draw a quick diagram. Aim for 15 questions a day and review every explanation.",
  },
};

const PAGE = 30;
const LETTERS = ["A", "B", "C", "D"];

function optionStyle(state: "idle" | "right" | "wrong" | "dim"): CSSProperties {
  const base: CSSProperties = {
    textAlign: "left",
    width: "100%",
    padding: "10px 12px",
    borderRadius: 10,
    border: "1px solid var(--line)",
    background: "var(--surface-2)",
    color: "var(--fg-soft)",
    font: "inherit",
    fontSize: 14,
    cursor: "pointer",
  };
  if (state === "right") return { ...base, borderColor: "var(--good)", color: "var(--good)" };
  if (state === "wrong") return { ...base, borderColor: "var(--bad-strong)", color: "var(--bad)" };
  if (state === "dim") return { ...base, opacity: 0.5, cursor: "default" };
  return base;
}

export default function Questions({
  config = APTITUDE_CONFIG,
  initialSection,
}: {
  config?: QuestionConfig;
  initialSection?: string;
}) {
  const SECTIONS = config.sections;
  const [section, setSection] = useState<Section>(initialSection ?? config.defaultSection);
  const [data, setData] = useState<ListResponse | null>(null);
  const [topic, setTopic] = useState("All");
  const [search, setSearch] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [chosen, setChosen] = useState<Record<string, number>>({});
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const summary = usePracticeSummary(refreshKey);

  // Safely access section progress only when the selected bucket has by_section.
  const sectionSolved = (id: string) => {
    const bucket = summary?.[config.ringKey];

    if (bucket && "by_section" in bucket) {
      return bucket.by_section[id];
    }

    return undefined;
  };

  // Restore every attempt this user has made, so solved and wrong questions survive a reload.
  useEffect(() => {
    get<StatusMap>("/api/practice/oa/status")
      .then((map) => {
        const restoredAnswers: Record<string, Answer> = {};
        const restoredChoice: Record<string, number> = {};
        for (const [id, s] of Object.entries(map)) {
          restoredAnswers[id] = { correct: s.solved, answer: s.answer, explanation: s.explanation };
          if (s.choice !== null) restoredChoice[id] = s.choice;
        }
        setAnswers(restoredAnswers);
        setChosen(restoredChoice);
      })
      .catch((err) => setError(errorMessage(err)));
  }, []);

  useEffect(() => {
    setLoading(true);
    setError("");
    setTopic("All");
    setShown(PAGE);
    get<ListResponse>(`/api/oa?section=${section}`)
      .then(setData)
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, [section]);

  const filtered = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.items.filter(
      (it) =>
        (topic === "All" || it.topic === topic) &&
        (q === "" || it.question.toLowerCase().includes(q) || it.topic.toLowerCase().includes(q)),
    );
  }, [data, topic, search]);

  const answered = filtered.filter((it) => answers[it.id]);
  const correct = answered.filter((it) => answers[it.id].correct).length;
  const wrong = answered.length - correct;
  const current = SECTIONS.find((s) => s.id === section) ?? SECTIONS[0];

  async function pick(item: Item, choice: number) {
    if (answers[item.id] || busy) return;
    setBusy(item.id);
    setError("");
    try {
      const r = await post<AttemptResponse>(`/api/practice/oa/${item.id}/attempt`, { choice });
      setChosen((c) => ({ ...c, [item.id]: choice }));
      setAnswers((a) => ({ ...a, [item.id]: { correct: r.correct, answer: r.answer, explanation: r.explanation } }));
      setRefreshKey((k) => k + 1);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  // Only wrong answers can be reset. Solved answers are locked on the server and here.
  async function resetItem(item: Item) {
    setBusy(item.id);
    setError("");
    try {
      await post<{ reset: boolean }>(`/api/practice/oa/${item.id}/reset`, {});
      setAnswers((a) => {
        const next = { ...a };
        delete next[item.id];
        return next;
      });
      setChosen((c) => {
        const next = { ...c };
        delete next[item.id];
        return next;
      });
      setRefreshKey((k) => k + 1);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  function stateFor(item: Item, index: number): "idle" | "right" | "wrong" | "dim" {
    const result = answers[item.id];
    if (!result) return "idle";
    if (index === result.answer) return "right";
    if (index === chosen[item.id]) return "wrong";
    return "dim";
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <Heading label={config.label} title={config.heading} />
      <section className="card card-sky" style={{ gap: 8 }}>
        <div className="label" style={{ color: "var(--sky)" }}>{config.kicker}</div>
        <div style={{ fontSize: 14, lineHeight: 1.7 }}>
          {config.intro[section] ?? ""}
        </div>
      </section>

      {error && <div className="error">{error}</div>}

      {summary && <ProgressRing bucket={summary[config.ringKey]} title={config.ringTitle} />}

      {/* Section selector: two options */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 12 }}>
        {SECTIONS.map((s) => (
          <button
            key={s.id}
            type="button"
            className="card"
            onClick={() => setSection(s.id)}
            style={{
              textAlign: "left",
              cursor: "pointer",
              color: "inherit",
              font: "inherit",
              borderColor: section === s.id ? "var(--sky)" : undefined,
            }}
          >
            <div className="label">{s.label}</div>
            <div className="h" style={{ fontSize: 22, marginTop: 6 }}>
              {section === s.id && data ? data.count : s.count} questions
              {sectionSolved(s.id) && ` · ${sectionSolved(s.id)?.solved} solved`}
            </div>
            <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>{s.hint}</div>
          </button>
        ))}
      </div>

      {/* Progress and filters */}
      <section className="card" style={{ gap: 12 }}>
        <div className="row row-between wrap">
          <span className="label">{current.label} practice</span>
          <span className="muted" style={{ fontSize: 13 }}>
            Attempted {answered.length} · Correct {correct} · Wrong {wrong} · of {filtered.length}
          </span>
        </div>
        <div className="row wrap" style={{ gap: 10 }}>
          <select
            className="select"
            value={topic}
            onChange={(e) => {
              setTopic(e.target.value);
              setShown(PAGE);
            }}
            style={{ maxWidth: 280 }}
          >
            <option value="All">All topics</option>
            {(data?.topics ?? []).map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
          <input
            className="input input-pill"
            style={{ flex: 1, minWidth: 200 }}
            placeholder="Search questions"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setShown(PAGE);
            }}
          />
        </div>
        {config.ringKey === "oa" && (
          <div className="muted" style={{ fontSize: 12 }}>
            The company names show which company tests usually include this kind of question. They are general patterns, not a record of each question.
          </div>
        )}
      </section>

      {loading && <div className="muted">Loading questions...</div>}

      {/* Questions */}
      {filtered.slice(0, shown).map((item, n) => {
        const result = answers[item.id];
        const solved = !!result && result.correct;
        const isWrong = !!result && !result.correct;
        return (
          <section key={item.id} className="card" style={{ gap: 12 }}>
            <div className="row row-between wrap">
              <span className="chip" style={{ cursor: "default" }}>{item.topic}</span>
              <span className="muted" style={{ fontSize: 12 }}>
                Q{n + 1} · {item.id}
                {solved && " · Solved (locked)"}
              </span>
            </div>

            <div style={{ fontSize: 15, lineHeight: 1.6 }}>{item.question}</div>

            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {item.options.map((opt, i) => (
                <button
                  key={i}
                  type="button"
                  style={optionStyle(stateFor(item, i))}
                  onClick={() => pick(item, i)}
                  disabled={!!result || busy === item.id}
                >
                  <strong style={{ marginRight: 8 }}>{LETTERS[i]}.</strong>
                  {opt}
                </button>
              ))}
            </div>

            {result && (
              <div className="notice" style={{ fontSize: 14, lineHeight: 1.6 }}>
                <strong style={{ color: result.correct ? "var(--good)" : "var(--bad)" }}>
                  {result.correct ? "Correct" : "Not quite"}.
                </strong>{" "}
                Answer: {LETTERS[result.answer]}. {result.explanation}
              </div>
            )}

            {isWrong && (
              <div className="row" style={{ gap: 10, alignItems: "center" }}>
                <button className="btn btn-small" onClick={() => resetItem(item)} disabled={busy === item.id}>
                  Reset and try again
                </button>
                <span className="muted" style={{ fontSize: 12 }}>Only wrong answers can be reset. Correct ones stay locked.</span>
              </div>
            )}

            <div className="chips" style={item.tests.length ? undefined : { display: "none" }}>
              <span className="muted" style={{ fontSize: 12, alignSelf: "center" }}>Common in:</span>
              {item.tests.map((t) => (
                <span key={t} className="chip" style={{ cursor: "default", color: "var(--muted)" }}>{t}</span>
              ))}
            </div>
          </section>
        );
      })}

      {filtered.length > shown && (
        <div className="row" style={{ justifyContent: "center" }}>
          <button className="btn" onClick={() => setShown((s) => s + PAGE)}>
            Show more ({filtered.length - shown} left)
          </button>
        </div>
      )}
    </div>
  );
}
