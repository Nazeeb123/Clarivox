import { useEffect, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent } from "react";
import { errorMessage, get, post } from "../api";
import ProgressRing from "../components/ProgressRing";
import { usePracticeSummary } from "../components/PracticeSummary";
import { getCachedPreferences, loadPreferences, PREFERENCES_EVENT, type Preferences } from "../preferences";

type Summary = {
  id: string;
  title: string;
  difficulty: string;
  topic: string;
  companies: string[];
  company_counts?: Record<string, number>;
  company_frequency?: number;
  generated?: boolean;
};

type Detail = Summary & {
  statement: string;
  examples: { input: string; output: string }[];
  function: string;
  starter: string;
  starters?: { python?: string; java?: string; cpp?: string };
  visible_tests: { args: unknown[]; expected: unknown }[];
};

type Language = "python" | "java" | "cpp";

type TestResult = {
  index: number;
  ok: boolean;
  hidden: boolean;
  error: string | null;
  args?: unknown[];
  expected?: unknown;
  got?: unknown;
};

type RunResult = {
  status: string;
  passed: number;
  total: number;
  tests: TestResult[];
  message?: string;
};

type CodeStatus = Record<string, { solved: boolean; wrong: boolean }>;

const LEVELS = ["All", "Easy", "Medium", "Hard"];
const draftKey = (id: string, language: string) => `draft:${id}:${language}`;
const LANGUAGE_KEYWORDS: Record<Language, ReadonlySet<string>> = {
  python: new Set("and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield False None True".split(" ")),
  java: new Set("abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while true false null var".split(" ")),
  cpp: new Set("alignas alignof and asm auto bool break case catch char class const constexpr continue default delete do double else enum explicit extern false float for friend goto if inline int long namespace new noexcept nullptr operator private protected public register return short signed sizeof static struct switch template this throw try typedef typename union unsigned using virtual void volatile while".split(" ")),
};
const LANGUAGE_TYPES: Record<Language, ReadonlySet<string>> = {
  python: new Set("bool bytearray bytes complex dict float frozenset int list object set slice str tuple".split(" ")),
  java: new Set("ArrayList Boolean Byte Character Double HashMap Integer List Long Map Object Scanner Set Short String".split(" ")),
  cpp: new Set("bool char double float int long short size_t string vector map set unordered_map unordered_set void".split(" ")),
};

// Coding settings are stored as "Python 3"-style names and easy/medium/hard. Map them to what this page supports.
function languageFromPref(value: unknown): Language {
  if (value === "Java") return "java";
  if (value === "C++") return "cpp";
  return "python";
}

function levelFromPref(value: unknown): string {
  if (value === "easy") return "Easy";
  if (value === "hard") return "Hard";
  if (value === "medium") return "Medium";
  return "All";
}

// Light editor theme: overrides the editor colours on this box only. "System" follows the device setting.
function editorThemeVars(theme: string): CSSProperties {
  const prefersLight = typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: light)").matches;
  const light = theme === "light" || (theme === "system" && prefersLight);
  return light
    ? ({ "--code-bg": "#f6f8fa", "--code-fg": "#1f2328", "--faint": "#8c959f" } as CSSProperties)
    : {};
}

function starterFor(problem: Detail, language: Language): string {
  // Older problem records expose one `starter`; newer records may expose `starters`.
  // Supporting both prevents the Coding page from crashing while a problem is opened.
  return problem.starters?.[language] ?? problem.starter;
}

function highlightCode(value: string, language: Language) {
  const pattern = /("""[\s\S]*?"""|'''[\s\S]*?'''|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|#[^\r\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|(?:0[xX][\da-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\.\d+)|[A-Za-z_$][\w$]*|\s+|[+\-*\/%=&|!<>^~?:]+|.)/gy;
  const tokens: { text: string; kind: string }[] = [];
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(value)) !== null) {
    const text = match[0];
    let kind = "";
    if (/^(?:\/\/|\/\*|#)/.test(text)) {
      kind = text.startsWith("#") && language !== "python" ? "directive" : "comment";
    } else if (/^(?:["'`])/.test(text)) {
      kind = "string";
    } else if (/^(?:0[xX][\da-fA-F]+|\d|\.\d)/.test(text)) {
      kind = "number";
    } else if (/^[A-Za-z_$]/.test(text)) {
      if (LANGUAGE_KEYWORDS[language].has(text)) {
        kind = "keyword";
      } else if (
        LANGUAGE_TYPES[language].has(text)
        || (language !== "python" && /^[A-Z]/.test(text))
      ) {
        kind = "type";
      } else if (/^\s*\(/.test(value.slice(pattern.lastIndex)) || ["print", "len", "range", "printf", "cout", "main"].includes(text)) {
        kind = "function";
      }
    } else if (/^[+\-*\/%=&|!<>^~?:]+$/.test(text)) {
      kind = "operator";
    }
    tokens.push({ text, kind });
  }

  return tokens.map(({ text, kind }, index) => (
    <span key={index} className={kind ? `code-token-${kind}` : undefined}>{text}</span>
  ));
}

function readDraft(id: string, language: string): string | null {
  try {
    return localStorage.getItem(draftKey(id, language));
  } catch {
    return null;
  }
}

function saveDraft(id: string, language: string, code: string) {
  try {
    localStorage.setItem(draftKey(id, language), code);
  } catch {
    // storage blocked: the code just won't be remembered
  }
}

function difficultyColor(level: string): string {
  if (level === "Easy") return "var(--good)";
  if (level === "Medium") return "var(--warn)";
  return "var(--bad-strong)";
}

const panel: CSSProperties = {
  background: "var(--surface)",
  border: "1px solid var(--line)",
  borderRadius: 16,
  backdropFilter: "blur(20px)",
  minHeight: 0,
};

const tabButton = (on: boolean): CSSProperties => ({
  background: "none",
  border: 0,
  borderBottom: on ? "2px solid var(--fg)" : "2px solid transparent",
  color: on ? "var(--fg)" : "var(--muted)",
  font: "inherit",
  fontSize: 13,
  padding: "10px 4px",
  marginRight: 18,
  cursor: "pointer",
});

function CodeEditor({
  value,
  onChange,
  onKeyDown,
  language,
  fontSize,
  showLineNumbers,
  syntaxHighlighting,
  themeVars,
}: {
  value: string;
  onChange: (v: string) => void;
  onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  language: Language;
  fontSize: number;
  showLineNumbers: boolean;
  syntaxHighlighting: boolean;
  themeVars: CSSProperties;
}) {
  const gutter = useRef<HTMLDivElement>(null);
  const highlightedCode = useRef<HTMLPreElement>(null);
  const lineCount = value.split("\n").length;
  const lineHeight = Math.round(fontSize * 1.6);

  return (
    <div
      style={{
        ...themeVars,
        display: "flex",
        flex: 1,
        minHeight: 0,
        background: "var(--code-bg)",
        borderRadius: 12,
        border: "1px solid var(--line)",
        overflow: "hidden",
      }}
    >
      {showLineNumbers && (
      <div
        ref={gutter}
        aria-hidden="true"
        style={{
          width: 46,
          flex: "none",
          padding: "12px 10px 12px 0",
          textAlign: "right",
          color: "var(--faint)",
          fontFamily: "ui-monospace, Consolas, monospace",
          fontSize,
          lineHeight: `${lineHeight}px`,
          overflow: "hidden",
          userSelect: "none",
        }}
      >
        {Array.from({ length: lineCount }).map((_, i) => (
          <div key={i}>{i + 1}</div>
        ))}
      </div>
      )}
      <div className="code-editor-input-wrap">
        <pre ref={highlightedCode} className="code-editor-highlight" aria-hidden="true" style={{ fontSize, lineHeight: `${lineHeight}px` }}>
          {syntaxHighlighting ? highlightCode(value, language) : value}
        </pre>
        <textarea
          className="code-editor-input"
          spellCheck={false}
          aria-label="Code editor"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          onScroll={(e) => {
            if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop;
            if (highlightedCode.current) {
              highlightedCode.current.scrollTop = e.currentTarget.scrollTop;
              highlightedCode.current.scrollLeft = e.currentTarget.scrollLeft;
            }
          }}
        style={{
          flex: 1,
          minWidth: 0,
          width: "100%",
          height: "100%",
          background: "transparent",
          color: "transparent",
          WebkitTextFillColor: "transparent",
          caretColor: "var(--code-fg)",
          border: 0,
          outline: "none",
          resize: "none",
          padding: "12px 14px 12px 6px",
          fontFamily: "ui-monospace, Consolas, monospace",
          fontSize,
          lineHeight: `${lineHeight}px`,
          whiteSpace: "pre",
          overflow: "auto",
          tabSize: 4,
        }}
        />
      </div>
    </div>
  );
}

export default function Code() {
  const [problems, setProblems] = useState<Summary[]>([]);
  const [level, setLevel] = useState("All");
  const [selected, setSelected] = useState<Detail | null>(null);
  const [code, setCode] = useState("");
  const [language, setLanguage] = useState<Language>("python");
  const [leftTab, setLeftTab] = useState<"description" | "examples" | "solution">("description");
  const [consoleTab, setConsoleTab] = useState<"testcase" | "result">("testcase");
  const [activeCase, setActiveCase] = useState(0);
  const [result, setResult] = useState<RunResult | null>(null);
  const [running, setRunning] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [status, setStatus] = useState<CodeStatus>({});
  const summary = usePracticeSummary(refreshKey);
  const [consoleOpen, setConsoleOpen] = useState(true);
  const [popup, setPopup] = useState<{ ok: boolean; text: string } | null>(null);
  const [solutionText, setSolutionText] = useState<string | null>(null);
  const [solutionExplanation, setSolutionExplanation] = useState<string | null>(null);
  const [showSolution, setShowSolution] = useState(false);
  const [prefs, setPrefs] = useState<Preferences>(() => getCachedPreferences() ?? {});
  const [openedAt, setOpenedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const visibleProblems = problems
    .filter((p) => level === "All" || p.difficulty === level)
    .sort((a, b) => (b.company_frequency ?? 0) - (a.company_frequency ?? 0));
  const solved = selected ? !!status[selected.id]?.solved : false;
  const timeLimit = Number(prefs.coding_time_limit_minutes ?? 0);
  useEffect(() => {
    if (!openedAt || !timeLimit) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [openedAt, timeLimit]);
  // Shows a countdown for the coding time limit. It informs the user; it does not block the editor.
  const remainingSeconds = openedAt && timeLimit
    ? Math.max(0, timeLimit * 60 - Math.floor((now - openedAt) / 1000))
    : null;

  async function loadStatus() {
    try {
      setStatus(await get<CodeStatus>("/api/practice/code/status"));
    } catch {
      // the page still works without the lock state
    }
  }

  async function open(id: string, lang: Language = language) {
    setError("");
    setShowSolution(false);
    setSolutionText(null);
    setSolutionExplanation(null);
    setResult(null);
    setConsoleTab("testcase");
    setActiveCase(0);
    try {
      const detail = await get<Detail>(`/api/problems/${id}`);
      setSelected(detail);
      setLanguage(lang);
      setOpenedAt(Date.now());
      setCode(readDraft(id, lang) ?? starterFor(detail, lang));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  useEffect(() => {
    const onPreferencesChanged = (event: Event) => setPrefs((event as CustomEvent<Preferences>).detail);
    window.addEventListener(PREFERENCES_EVENT, onPreferencesChanged);
    loadPreferences()
      .catch(() => ({}) as Preferences)
      .then((p) => {
        setPrefs(p);
        const lang = languageFromPref(p.default_programming_language);
        const diff = levelFromPref(p.default_coding_difficulty);
        setLanguage(lang);
        setLevel(diff);
        return get<Summary[]>("/api/problems").then((list) => {
          setProblems(list);
          const first = list.find((item) => diff === "All" || item.difficulty === diff) ?? list[0];
          if (first) open(first.id, lang);
        });
      })
      .catch((err) => setError(errorMessage(err)));
    loadStatus();
    return () => window.removeEventListener(PREFERENCES_EVENT, onPreferencesChanged);
    // Loads the list once when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function step(direction: 1 | -1) {
    if (!selected) return;
    const index = visibleProblems.findIndex((p) => p.id === selected.id);
    const next = visibleProblems[index + direction];
    if (next) open(next.id);
  }

  function onCodeChange(value: string) {
    if (solved) return;
    setCode(value);
    if (selected) saveDraft(selected.id, language, value);
  }

  // Only wrong attempts can be reset. Solved problems stay locked.
  async function resetCode() {
    if (!selected || solved) return;
    setError("");
    try {
      await post<{ reset: boolean }>(`/api/practice/code/${selected.id}/reset`, {});
      setStatus((s) => {
        const next = { ...s };
        delete next[selected.id];
        return next;
      });
      setRefreshKey((k) => k + 1);
      const starter = starterFor(selected, language);
      setCode(starter);
      saveDraft(selected.id, language, starter);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function changeLanguage(next: Language) {
    if (!selected) return;
    setLanguage(next);
    setResult(null);
    setCode(readDraft(selected.id, next) ?? starterFor(selected, next));
  }

  // Tab inserts four spaces instead of moving focus out of the editor.
  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key !== "Tab") return;
    e.preventDefault();
    const el = e.currentTarget;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    onCodeChange(code.slice(0, start) + "    " + code.slice(end));
    requestAnimationFrame(() => {
      el.selectionStart = el.selectionEnd = start + 4;
    });
  }

  // Writes and checks a solution for the problem on the page (it does not create a new problem).
  async function generate() {
    if (!selected) return;
    setGenerating(true);
    setError("");
    try {
      const r = await post<{ solution: string; explanation: string }>(`/api/problems/${selected.id}/solve`, {});
      setSolutionText(r.solution);
      setSolutionExplanation(r.explanation);
      setShowSolution(true);
      setLeftTab("solution");
      if (language === "python") {
        setCode(r.solution);
        saveDraft(selected.id, "python", r.solution);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setGenerating(false);
    }
  }

  // Loads the stored reference solution for a generated problem.
  async function loadSolution(id: string): Promise<string | null> {
    try {
      const r = await get<{ solution: string }>(`/api/practice/code/${id}/solution`);
      setSolutionText(r.solution);
      return r.solution;
    } catch {
      setSolutionText(null);
      return null;
    }
  }

  async function run() {
    if (!selected) return;
    setRunning(true);
    setError("");
    setResult(null);
    try {
      const r = await post<RunResult>(`/api/practice/code/${selected.id}/run`, { code, language });
      setResult(r);
      setConsoleTab("result");
      setConsoleOpen(true);
      const ok = r.status === "Accepted";
      setPopup({
        ok,
        text: ok
          ? `It is correct. ${r.passed}/${r.total} tests passed.`
          : `It is not correct yet. ${r.passed}/${r.total} tests passed. Open Result to see what failed.`,
      });
      await loadStatus();
      setRefreshKey((k) => k + 1);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRunning(false);
    }
  }

  const testCases = selected?.visible_tests ?? [];
  const statusColor = result?.status === "Accepted" ? "var(--good)" : "var(--bad-strong)";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, minHeight: "calc(100vh - 130px)" }}>
      {summary && <ProgressRing bucket={summary.code} title="Coding problems" />}

      {/* Top bar: problem picker, prev/next, run */}
      <div style={{ ...panel, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", padding: "10px 14px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <button className="btn btn-small" onClick={() => step(-1)} aria-label="Previous problem">←</button>
          <select
            className="select"
            style={{ width: 260, height: 34, padding: "4px 10px" }}
            value={selected?.id ?? ""}
            onChange={(e) => open(e.target.value)}
          >
            {visibleProblems.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}{p.company_frequency ? ` (${p.company_frequency} reports)` : ""}
              </option>
            ))}
          </select>
          <button className="btn btn-small" onClick={() => step(1)} aria-label="Next problem">→</button>
          <div className="chips" style={{ marginLeft: 8 }}>
            {LEVELS.map((l) => (
              <button key={l} className={`chip ${level === l ? "on" : ""}`} onClick={() => setLevel(l)}>{l}</button>
            ))}
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          {remainingSeconds !== null && (
            <span className="chip" style={{ cursor: "default", color: remainingSeconds === 0 ? "var(--bad-strong)" : undefined }}>
              {remainingSeconds === 0 ? "Time's up" : `${Math.floor(remainingSeconds / 60)}:${String(remainingSeconds % 60).padStart(2, "0")}`}
            </span>
          )}
          <button className="btn btn-small" onClick={generate} disabled={generating || running}>
            {generating ? "Generating solution..." : "Generate solution for this question"}
          </button>
          <button className="btn btn-primary btn-small" onClick={run} disabled={running || !selected}>
            {running ? "Running..." : "Run"}
          </button>
        </div>
      </div>

      {error && <div className="error">{error}</div>}

      <div style={{ display: "grid", gridTemplateColumns: "minmax(320px, 0.95fr) 1.05fr", gap: 12, flex: 1, minHeight: 0 }}>
        {/* Left: description */}
        <section style={{ ...panel, display: "flex", flexDirection: "column", padding: "0 18px 18px", overflow: "hidden" }}>
          <div style={{ borderBottom: "1px solid var(--line)", marginBottom: 14 }}>
            <button style={tabButton(leftTab === "description")} onClick={() => setLeftTab("description")}>Description</button>
            <button style={tabButton(leftTab === "examples")} onClick={() => setLeftTab("examples")}>Examples</button>
            {solutionText && <button style={tabButton(leftTab === "solution")} onClick={() => setLeftTab("solution")}>AI Solution</button>}
          </div>

          {!selected && <div className="muted">Pick a problem to start.</div>}

          {selected && (
            <div style={{ overflowY: "auto", display: "flex", flexDirection: "column", gap: 14 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <span className="h" style={{ fontSize: 20 }}>{selected.title}</span>
                <span style={{ fontSize: 12, color: difficultyColor(selected.difficulty), border: `1px solid ${difficultyColor(selected.difficulty)}`, borderRadius: 999, padding: "2px 10px" }}>
                  {selected.difficulty}
                </span>
                {selected.generated && (
                  <span className="chip" style={{ cursor: "default", color: "var(--sky)" }}>AI draft</span>
                )}
                {solved && (
                  <span className="chip" style={{ cursor: "default", color: "var(--good)" }}>✓ Solved (locked)</span>
                )}
              </div>

              <div className="chips">
                <span className="chip" style={{ cursor: "default" }}>{selected.topic}</span>
                {selected.companies.map((c) => (
                  <span key={c} className="chip" style={{ cursor: "default", color: "var(--muted)" }}>
                    {c}{selected.company_counts?.[c] ? ` · ${selected.company_counts[c]}` : ""}
                  </span>
                ))}
              </div>

              {leftTab === "description" ? (
                <>
                  <div style={{ fontSize: 14, lineHeight: 1.7, color: "var(--fg-soft)" }}>{selected.statement}</div>
                  {selected.examples.map((ex, i) => (
                    <div key={i} style={{ fontSize: 13, lineHeight: 1.7 }}>
                      <div style={{ fontWeight: 600, marginBottom: 4 }}>Example {i + 1}:</div>
                      <pre style={{ margin: 0, background: "var(--code-bg)", border: "1px solid var(--line)", borderRadius: 10, padding: 12, whiteSpace: "pre-wrap", color: "var(--code-fg)" }}>
{`Input: ${ex.input}\nOutput: ${ex.output}`}
                      </pre>
                    </div>
                  ))}
                </>
              ) : leftTab === "examples" ? (
                selected.examples.map((ex, i) => (
                  <div key={i} className="card" style={{ padding: 14, fontSize: 13, lineHeight: 1.7 }}>
                    <div className="muted">Input: {ex.input}</div>
                    <div>Output: {ex.output}</div>
                  </div>
                ))) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                  <div className="label">Generated code</div>
                  <pre style={{ margin: 0, background: "var(--code-bg)", border: "1px solid var(--line)", borderRadius: 10, padding: 12, whiteSpace: "pre-wrap", color: "var(--code-fg)", fontSize: 13 }}>{solutionText}</pre>
                  <div className="label">How it works</div>
                  <div style={{ fontSize: 14, lineHeight: 1.7, color: "var(--fg-soft)", whiteSpace: "pre-wrap" }}>{solutionExplanation || "This solution was generated for the selected question and verified against its test cases."}</div>
                </div>
              )}

              {selected && (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <button
                    className="btn btn-small"
                    style={{ alignSelf: "flex-start" }}
                    onClick={async () => {
                      if (!showSolution && solutionText === null) await loadSolution(selected.id);
                      setShowSolution((s) => !s);
                    }}
                  >
                    {showSolution ? "Hide solution" : "Show solution"}
                  </button>
                  {showSolution && !solutionText && (
                    <div className="muted" style={{ fontSize: 13 }}>No solution yet. Click Generate with AI.</div>
                  )}
                  {showSolution && solutionText && (
                    <pre style={{ margin: 0, background: "var(--code-bg)", border: "1px solid var(--line)", borderRadius: 10, padding: 12, whiteSpace: "pre-wrap", color: "var(--code-fg)", fontSize: 13 }}>
{solutionText}
                    </pre>
                  )}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Right: editor and console */}
        <section style={{ display: "flex", flexDirection: "column", gap: 12, minHeight: 0 }}>
          <div style={{ ...panel, display: "flex", flexDirection: "column", minHeight: 520, padding: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, gap: 8 }}>
              <select
                className="select"
                aria-label="Programming language"
                value={language}
                onChange={(e) => changeLanguage(e.target.value as Language)}
                style={{ height: 34, padding: "4px 10px" }}
              >
                <option value="python">Python 3</option>
                <option value="java">Java</option>
                <option value="cpp">C++</option>
              </select>
              <button className="btn btn-small" onClick={resetCode} disabled={!selected || solved}>
                {solved ? "Solved (locked)" : "Reset code"}
              </button>
            </div>
            <CodeEditor
              value={code}
              language={language}
              onChange={onCodeChange}
              onKeyDown={onKeyDown}
              fontSize={Number(prefs.editor_font_size ?? 13)}
              showLineNumbers={prefs.line_numbers !== false}
              syntaxHighlighting={prefs.syntax_highlighting !== false}
              themeVars={editorThemeVars(String(prefs.editor_theme ?? "dark"))}
            />
            {language !== "python" && (
              <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>
                Java and C++ runs require the matching compiler installed on the backend.
              </div>
            )}
          </div>

          {/* Console */}
          <div style={{ ...panel, height: consoleOpen ? 280 : "auto", display: "flex", flexDirection: "column", padding: "0 16px 14px" }}>
            <div style={{ borderBottom: consoleOpen ? "1px solid var(--line)" : "none", marginBottom: consoleOpen ? 12 : 0, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div>
                <button style={tabButton(consoleTab === "testcase")} onClick={() => { setConsoleTab("testcase"); setConsoleOpen(true); }}>Testcase</button>
                <button style={tabButton(consoleTab === "result")} onClick={() => { setConsoleTab("result"); setConsoleOpen(true); }}>
                  Result
                </button>
              </div>
              <button
                onClick={() => setConsoleOpen((o) => !o)}
                aria-label={consoleOpen ? "Hide console to see code" : "Show console"}
                style={{ background: "none", border: 0, color: "var(--muted)", cursor: "pointer", fontSize: 14, padding: "4px 8px" }}
              >
                {consoleOpen ? "▼" : "▲"}
              </button>
            </div>

            {consoleOpen && (
            <div style={{ overflowY: "auto", minHeight: 0, flex: 1 }}>
              {consoleTab === "testcase" && (
                <>
                  {testCases.length > 0 && (
                    <div className="chips" style={{ marginBottom: 10 }}>
                      {testCases.map((_, i) => (
                        <button key={i} className={`chip ${activeCase === i ? "on" : ""}`} onClick={() => setActiveCase(i)}>
                          Case {i + 1}
                        </button>
                      ))}
                    </div>
                  )}
                  {testCases[activeCase] && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 13 }}>
                      <div className="muted">Input</div>
                      <pre style={{ margin: 0, background: "var(--code-bg)", border: "1px solid var(--line)", borderRadius: 10, padding: 10, color: "var(--code-fg)" }}>
{testCases[activeCase].args.map((a) => JSON.stringify(a)).join("\n")}
                      </pre>
                      <div className="muted">Expected</div>
                      <pre style={{ margin: 0, background: "var(--code-bg)", border: "1px solid var(--line)", borderRadius: 10, padding: 10, color: "var(--code-fg)" }}>
{JSON.stringify(testCases[activeCase].expected)}
                      </pre>
                    </div>
                  )}
                  {testCases.length === 0 && <div className="muted" style={{ fontSize: 13 }}>No sample cases for this problem.</div>}
                </>
              )}

              {consoleTab === "result" && (
                <>
                  {!result && <div className="muted" style={{ fontSize: 13 }}>Press Run to test your code.</div>}
                  {result && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 10, fontSize: 13 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                        <span className="h" style={{ fontSize: 18, color: statusColor }}>{result.status}</span>
                        <span className="muted">{result.passed} / {result.total} testcases passed</span>
                      </div>
                      {result.message && (
                        <pre style={{ margin: 0, background: "var(--code-bg)", border: "1px solid var(--bad-strong)", borderRadius: 10, padding: 10, color: "var(--bad)", whiteSpace: "pre-wrap" }}>
{result.message}
                        </pre>
                      )}
                      {result.tests.map((t) =>
                        t.hidden ? (
                          <div key={t.index} style={{ display: "flex", gap: 8, alignItems: "center" }}>
                            <span style={{ color: t.ok ? "var(--good)" : "var(--bad-strong)" }}>{t.ok ? "✓" : "✗"}</span>
                            Hidden testcase {t.index + 1}: {t.ok ? "passed" : "failed"}
                          </div>
                        ) : (
                          <div key={t.index} style={{ borderTop: "1px solid var(--line)", paddingTop: 8 }}>
                            <div style={{ color: t.ok ? "var(--good)" : "var(--bad-strong)" }}>
                              {t.ok ? "✓" : "✗"} Testcase {t.index + 1}
                            </div>
                            <div className="muted">Input: {JSON.stringify(t.args)}</div>
                            <div className="muted">Expected: {JSON.stringify(t.expected)}</div>
                            {t.error ? (
                              <div style={{ color: "var(--bad)" }}>{t.error}</div>
                            ) : (
                              <div className="muted">Output: {JSON.stringify(t.got)}</div>
                            )}
                          </div>
                        ),
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
            )}
          </div>
        </section>
      </div>

      {popup && (
        <div
          onClick={() => setPopup(null)}
          style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 50 }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="card"
            style={{ width: 340, textAlign: "center", gap: 10, borderColor: popup.ok ? "var(--good)" : "var(--bad-strong)" }}
          >
            <div className="h" style={{ fontSize: 22, color: popup.ok ? "var(--good)" : "var(--bad-strong)" }}>
              {popup.ok ? "Done" : "Wrong"}
            </div>
            <div style={{ fontSize: 14 }}>{popup.text}</div>
            <button className="btn btn-small" onClick={() => setPopup(null)}>Close</button>
          </div>
        </div>
      )}
    </div>
  );
}