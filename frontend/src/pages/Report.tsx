import { useEffect, useState } from "react";
import type { CSSProperties } from "react";
import { errorMessage, get, post } from "../api";
import type { PageId } from "../components/Layout";
import { Heading } from "../components/Shell";

export type Overview = {
  readiness: number | null;
  interview: {
    total_answers: number;
    mock_interviews: number;
    topics: { topic: string; answers: number; average: number }[];
    weak_topics: string[];
    recent_scores: number[];
  };
  consistency: {
    weekly_active_days: number;
    streak_days: number;
    longest_streak_days: number;
    activity_calendar: { day: string; active: boolean }[];
  };
  recent_activity: { type: string; title: string; at: string; solved: boolean }[];
  coding: { solved: number; attempted: number; total: number };
  fundamentals: {
    solved: number;
    attempted: number;
    total: number;
    by_section: Record<string, { label: string; solved: number; total: number }>;
  };
  aptitude: { solved: number; attempted: number; total: number };
  challenges: { topic: string; graded: number; open: number; average: number | null }[];
};

export type TopicFeedback = {
  topic: string;
  summary: string;
  strengths: string[];
  improve: string[];
  practise_next: string;
};

export type Insights = { overall: string; topics: TopicFeedback[] };

export type Challenge = {
  id: number;
  topic: string;
  question: string;
  options: string[];
  answer: string | null;
  selected_option: number | null;
  correct_option: number | null;
  explanation: string | null;
  score: number | null;
  feedback: string;
  graded: boolean;
  ideal: string | null;
};

type Review = {
  period: "weekly" | "monthly"; start: string; end: string; score: number | null; has_sufficient_activity: boolean;
  score_methodology: { key: string; label: string; value: number | null; weight: number; included: boolean; applied_weight: number; observations: number }[];
  metrics: Record<string, number | null>; areas: { area: string; score: number; observations: number }[];
  strongest_areas: { area: string; score: number }[]; weakest_areas: { area: string; score: number }[];
  priorities: string[]; daily_activity: { day: string; attempts: number; solved: number; active: boolean }[];
  comparison: { previous_score: number | null; score_change: number | null; previous_period_has_activity: boolean; previous_metrics: Record<string, number | null> };
  trend?: { period: string; start: string; score: number | null }[];
  note: string;
};

// Colours used across the progress page. Hex values only, so the glow can add an alpha suffix.
const COLORS = {
  teal: "#2dd4bf",
  sky: "#38bdf8",
  violet: "#a78bfa",
  amber: "#fbbf24",
  coral: "#f87171",
  green: "#4ade80",
};

const cellStyle: CSSProperties = { padding: "10px 8px", verticalAlign: "middle" };
const headStyle: CSSProperties = { ...cellStyle, color: "var(--muted)", fontWeight: 600, fontSize: 12, textTransform: "uppercase", letterSpacing: 0.4 };

function formatCalendarDay(day: string): string {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(new Date(`${day}T12:00:00`));
}

// Ring showing a value out of 100 (or any max), with the centre text. The track adapts to the theme.
function Donut({
  segments,
  center,
  sub,
  size = 150,
  stroke = 14,
}: {
  segments: { value: number; color: string }[];
  center: string;
  sub?: string;
  size?: number;
  stroke?: number;
}) {
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const total = segments.reduce((n, s) => n + s.value, 0) || 1;
  let cursor = 0;
  return (
    <div style={{ position: "relative", width: size, height: size, flexShrink: 0 }}>
      <svg width={size} height={size} style={{ transform: "rotate(-90deg)", overflow: "visible" }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="currentColor" strokeOpacity={0.1} strokeWidth={stroke} />
        {segments.filter((s) => s.value > 0).map((s, i) => {
          const share = (s.value / total) * circ;
          const length = Math.max(0, share - 4);
          const offset = cursor;
          cursor += share;
          return (
            <circle
              key={i}
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={s.color}
              strokeWidth={stroke}
              strokeLinecap="round"
              strokeDasharray={`${length} ${circ}`}
              strokeDashoffset={-offset}
              style={{ filter: `drop-shadow(0 0 6px ${s.color})` }}
            />
          );
        })}
      </svg>
      <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
        <div className="h" style={{ fontSize: size > 130 ? 28 : 22, lineHeight: 1 }}>{center}</div>
        {sub && <div className="muted" style={{ fontSize: 11, marginTop: 4, textAlign: "center" }}>{sub}</div>}
      </div>
    </div>
  );
}

// Thin rounded bar with a glowing fill.
function ProgressLine({ value, max = 10, color }: { value: number; max?: number; color: string }) {
  const pct = Math.max(0, Math.min(100, (value / (max || 1)) * 100));
  return (
    <div style={{ height: 8, borderRadius: 99, background: "color-mix(in srgb, currentColor 10%, transparent)", overflow: "hidden" }}>
      <div
        style={{
          width: `${pct}%`,
          height: "100%",
          borderRadius: 99,
          background: `linear-gradient(90deg, ${color}, ${color}aa)`,
          boxShadow: `0 0 10px ${color}88`,
          transition: "width 0.4s ease",
        }}
      />
    </div>
  );
}

// Vertical bars with labels underneath. Each bar can have its own colour.
function MiniBars({
  items,
  height = 140,
  color = COLORS.sky,
  max,
}: {
  items: { label: string; value: number; title?: string; color?: string }[];
  height?: number;
  color?: string;
  max?: number;
}) {
  const top = max ?? Math.max(1, ...items.map((item) => item.value));
  return (
    <div style={{ display: "flex", alignItems: "flex-end", gap: 8, height: height + 24 }}>
      {items.map((item, i) => {
        const barColor = item.color ?? color;
        return (
          <div
            key={i}
            title={item.title ?? `${item.label}: ${item.value}`}
            style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "flex-end", height: "100%" }}
          >
            <div
              style={{
                width: "100%",
                maxWidth: 36,
                height: `${Math.max(4, (item.value / top) * height)}px`,
                borderRadius: 8,
                background: `linear-gradient(180deg, ${barColor}, ${barColor}55)`,
                boxShadow: `0 0 12px ${barColor}55`,
              }}
            />
            <small className="muted" style={{ fontSize: 11, marginTop: 6, whiteSpace: "nowrap" }}>{item.label}</small>
          </div>
        );
      })}
    </div>
  );
}

// Line chart with a fixed vertical scale and labels underneath. Null values leave a gap.
function LineChart({
  series,
  labels,
  max = 100,
  height = 180,
}: {
  series: { name: string; color: string; values: (number | null)[] }[];
  labels: string[];
  max?: number;
  height?: number;
}) {
  const width = 640;
  const pad = 28;
  const n = labels.length;
  const x = (i: number) => (n <= 1 ? width / 2 : pad + (i * (width - pad * 2)) / (n - 1));
  const y = (v: number) => height - pad - (Math.min(v, max) / max) * (height - pad * 2);
  const gridLines = [0, max / 4, max / 2, (max * 3) / 4, max];
  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" style={{ display: "block", overflow: "visible" }}>
        {gridLines.map((v) => (
          <g key={v}>
            <line x1={pad} x2={width - pad} y1={y(v)} y2={y(v)} stroke="currentColor" strokeOpacity={0.08} />
            <text x={4} y={y(v) + 4} fontSize="11" fill="currentColor" opacity={0.6}>{Math.round(v)}</text>
          </g>
        ))}
        {series.map((s) => {
          const points = s.values.flatMap((v, i) => (v === null ? [] : [[x(i), y(v)] as [number, number]]));
          const d = points.map(([px, py], i) => `${i === 0 ? "M" : "L"}${px},${py}`).join(" ");
          return (
            <g key={s.name}>
              <path d={d} fill="none" stroke={s.color} strokeWidth={2.5} style={{ filter: `drop-shadow(0 0 4px ${s.color})` }} />
              {points.map(([px, py], i) => (
                <circle key={i} cx={px} cy={py} r={3.5} fill={s.color} />
              ))}
            </g>
          );
        })}
        {labels.map((label, i) => (
          <text key={i} x={x(i)} y={height - 6} fontSize="11" textAnchor="middle" fill="currentColor" opacity={0.6}>{label}</text>
        ))}
      </svg>
      <div className="row wrap" style={{ gap: 14, marginTop: 6 }}>
        {series.map((s) => (
          <span key={s.name} className="row" style={{ gap: 6, fontSize: 12, alignItems: "center" }}>
            <i style={{ width: 10, height: 10, borderRadius: 99, background: s.color, boxShadow: `0 0 8px ${s.color}`, display: "inline-block" }} />
            {s.name}
          </span>
        ))}
      </div>
    </div>
  );
}

// Calendar of recent days. Active days glow; empty days use a faint tint from the text colour.
function ActivityGrid({ days }: { days: { day: string; active: boolean }[] }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: 8 }} aria-label="Recent activity calendar">
      {days.map((item) => {
        const label = formatCalendarDay(item.day);
        return (
          <div
            key={item.day}
            title={`${label}${item.active ? " · active" : " · no activity"}`}
            style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4, minWidth: 0 }}
          >
            <div
              style={{
                width: "100%",
                height: 40,
                borderRadius: 10,
                background: item.active
                  ? `linear-gradient(180deg, ${COLORS.teal}, ${COLORS.sky})`
                  : "color-mix(in srgb, currentColor 8%, transparent)",
                boxShadow: item.active ? `0 0 14px ${COLORS.teal}66` : undefined,
              }}
            />
            <small className="muted" style={{ fontSize: 11 }}>{label}</small>
          </div>
        );
      })}
    </div>
  );
}

function ReviewPanel({
  review,
  onNavigate,
}: {
  review: Review | null;
  onNavigate: (page: PageId) => void;
}) {
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState<"plan" | "feedback" | "">("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  if (!review) return <div className="muted">Loading review…</div>;
  const currentReview = review;
  const metrics = currentReview.metrics;
  async function createPlan() {
    setBusy("plan");
    setError("");
    setMessage("");
    try {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      const result = await post<{ created: boolean }>(`/api/progress/${currentReview.period}/plan`, { timezone });
      setMessage(result.created ? "Your plan is ready." : "Your existing plan is ready.");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }
  async function loadFeedback() {
    setBusy("feedback");
    setError("");
    try {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      const result = await post<{ feedback: string; source: string }>(`/api/progress/${currentReview.period}/feedback`, { timezone });
      setFeedback(`${result.feedback}${result.source === "deterministic" ? " (based on recorded activity)" : ""}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }
  const scoreValue = currentReview.score ?? 0;
  return (
    <div style={{ display: "grid", gap: 16 }}>
      <section className="card" style={{ gap: 16 }}>
        <div className="row row-between wrap" style={{ gap: 16 }}>
          <div>
            <div className="label">{currentReview.period} performance</div>
            <div className="muted" style={{ fontSize: 13 }}>{currentReview.start} to {currentReview.end}</div>
          </div>
          <div className="muted" style={{ fontSize: 13, maxWidth: 360, textAlign: "right" }}>
            {currentReview.has_sufficient_activity
              ? "Score uses only metrics you have actually recorded."
              : "No score yet — complete an activity to establish a measured baseline."}
          </div>
        </div>
        <div className="row wrap" style={{ gap: 28, alignItems: "center", justifyContent: "space-around" }}>
          <Donut
            segments={[{ value: scoreValue, color: COLORS.sky }]}
            center={currentReview.score === null ? "—" : `${currentReview.score}`}
            sub="out of 100"
            size={170}
          />
          <div style={{ display: "flex", flexDirection: "column", gap: 12, flex: 1, minWidth: 180 }}>
            {currentReview.comparison.score_change !== null && (
              <div className="notice">
                {currentReview.comparison.score_change >= 0 ? "+" : ""}{currentReview.comparison.score_change} points compared with the previous period.
              </div>
            )}
            {currentReview.comparison.previous_score === null && (
              <div className="muted" style={{ fontSize: 13 }}>No previous-period score is available for comparison.</div>
            )}
            {currentReview.priorities.length > 0 && (
              <ol style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 6, fontSize: 14 }}>
                {currentReview.priorities.map((item) => <li key={item}>{item}</li>)}
              </ol>
            )}
          </div>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn btn-primary" onClick={createPlan} disabled={busy !== ""}>
            {busy === "plan" ? "Creating…" : `Create ${currentReview.period} plan`}
          </button>
          <button className="btn" onClick={loadFeedback} disabled={busy !== ""}>
            {busy === "feedback" ? "Writing…" : "Get AI explanation"}
          </button>
          <button className="btn" onClick={() => onNavigate("plan")}>View study plan</button>
        </div>
        {error && <div className="error">{error}</div>}
        {message && <div className="notice">{message}</div>}
        {feedback && <div className="notice">{feedback}</div>}
      </section>

      <section className="card" style={{ gap: 12 }}>
        <div className="label">Measured results</div>
        <div className="bento">
          <Tile label="DSA" value={`${metrics.dsa_solved ?? 0}/${metrics.dsa_attempted ?? 0}`} sub={metrics.coding_accuracy === null ? "No attempts yet" : `${metrics.coding_accuracy}% accuracy`} />
          <Tile label="Interview" value={`${metrics.interview_performance ?? "—"}${metrics.interview_performance === null ? "" : "%"}`} sub={`${metrics.interview_answers ?? 0} answers · ${metrics.mock_interviews ?? 0} mocks`} tone="teal" />
          <Tile label="Learning" value={`${metrics.learning_solved ?? 0}/${metrics.learning_attempted ?? 0}`} sub={metrics.learning_accuracy === null ? "No attempts yet" : `${metrics.learning_accuracy}% accuracy`} />
          <Tile label="Consistency" value={`${metrics.active_study_days ?? 0} days`} sub={metrics.task_completion === null ? "No plan tasks yet" : `${metrics.task_completion}% plan completion`} tone="coral" />
        </div>
        <small className="muted">{review.note}</small>
      </section>

      <section className="card" style={{ gap: 12 }}>
        <div className="label">How this score is calculated</div>
        <div className="muted" style={{ fontSize: 13 }}>Only available measures contribute. Weights are proportionally adjusted; untracked time is excluded.</div>
        {currentReview.score_methodology.map((item) => (
          <div key={item.key} style={{ display: "flex", flexDirection: "column", gap: 6, borderTop: "1px solid var(--line)", padding: "10px 0" }}>
            <div className="row row-between" style={{ fontSize: 14 }}>
              <span>
                {item.label}{" "}
                <small className="muted">({item.included ? `${item.applied_weight}% applied · ${item.observations} observations` : `${item.weight}% base weight · not measured`})</small>
              </span>
              <strong>{item.value === null ? "Not measured" : `${item.value}%`}</strong>
            </div>
            <ProgressLine value={item.value ?? 0} max={100} color={item.included ? COLORS.teal : COLORS.coral} />
          </div>
        ))}
      </section>

      <section className="card" style={{ gap: 12 }}>
        <div className="label">Activity trend</div>
        <MiniBars
          items={currentReview.daily_activity.map((day) => ({
            label: day.day.slice(5),
            value: day.attempts,
            title: `${day.day}: ${day.attempts} attempts`,
            color: day.solved > 0 ? COLORS.teal : COLORS.sky,
          }))}
          height={110}
        />
      </section>

      {currentReview.period === "monthly" && currentReview.trend && (
        <section className="card" style={{ gap: 12 }}>
          <div className="label">Monthly score history</div>
          <LineChart
            series={[{ name: "Score", color: COLORS.sky, values: currentReview.trend.map((item) => item.score) }]}
            labels={currentReview.trend.map((item) => item.period)}
          />
        </section>
      )}

      <section className="card" style={{ gap: 12 }}>
        <div className="label">Strengths and improvement areas</div>
        <div className="bento">
          <div>
            <strong style={{ color: "var(--good)" }}>Strongest</strong>
            {currentReview.strongest_areas.length ? (
              <ul>{currentReview.strongest_areas.map((item) => <li key={item.area}>{item.area} · {item.score}%</li>)}</ul>
            ) : (
              <p className="muted">Not enough scored observations yet.</p>
            )}
          </div>
          <div>
            <strong style={{ color: "var(--bad)" }}>Needs attention</strong>
            {currentReview.weakest_areas.length ? (
              <ul>{currentReview.weakest_areas.map((item) => <li key={item.area}>{item.area} · {item.score}%</li>)}</ul>
            ) : (
              <p className="muted">Not enough scored observations yet.</p>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

// Stat card with a coloured top edge and a glowing value.
function Tile({
  label,
  value,
  sub,
  tone,
  onOpen,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: "sky" | "coral" | "teal";
  onOpen?: () => void;
}) {
  const color = tone === "coral" ? COLORS.coral : tone === "teal" ? COLORS.teal : COLORS.sky;
  return (
    <section className="card" style={{ gap: 6, borderTop: `2px solid ${color}` }}>
      <div className="label">{label}</div>
      <div className="h" style={{ fontSize: 32, lineHeight: 1.1, textShadow: `0 0 18px ${color}66` }}>{value}</div>
      {sub && <div className="muted" style={{ fontSize: 13 }}>{sub}</div>}
      {onOpen && <button className="btn btn-small" onClick={onOpen} style={{ alignSelf: "flex-start" }}>Open questions</button>}
    </section>
  );
}

export default function Report({
  onPractise,
  onNavigate,
  initialTab = "overview",
}: {
  onPractise: (topic: string) => void;
  onNavigate: (page: PageId) => void;
  initialTab?: "overview" | "weekly" | "monthly";
}) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [insights, setInsights] = useState<Insights | null>(null);
  const [sets, setSets] = useState<Record<string, Challenge[]>>({});
  const [choices, setChoices] = useState<Record<number, number>>({});
  const [openTopic, setOpenTopic] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<"overview" | "weekly" | "monthly">(initialTab);
  const [weekly, setWeekly] = useState<Review | null>(null);
  const [monthly, setMonthly] = useState<Review | null>(null);

  function loadOverview() {
    const timezone = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
    return get<Overview>(`/api/progress/overview?timezone=${timezone}`).then(setOverview);
  }

  useEffect(() => {
    const timezone = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
    loadOverview().catch((err) => setError(errorMessage(err)));
    get<Insights>("/api/progress/insights").then(setInsights).catch(() => {});
    get<Review>(`/api/progress/weekly?timezone=${timezone}`).then(setWeekly).catch((err) => setError(errorMessage(err)));
    get<Review>(`/api/progress/monthly?timezone=${timezone}`).then(setMonthly).catch((err) => setError(errorMessage(err)));
  }, []);

  // Fundamentals topics first (their labels), then the interview topics the user has practised.
  const topics = overview
    ? Array.from(
        new Set([
          ...Object.values(overview.fundamentals.by_section).map((s) => s.label),
          ...overview.interview.topics.map((t) => t.topic),
          ...overview.challenges.map((c) => c.topic),
        ]),
      )
    : [];

  async function openChallenges(topic: string) {
    setOpenTopic(topic);
    setError("");
    if (sets[topic]) return;
    setBusy(topic);
    try {
      const rows = await get<Challenge[]>(`/api/challenges?topic=${encodeURIComponent(topic)}`);
      setSets((s) => ({ ...s, [topic]: rows }));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function getNewSet(topic: string) {
    setBusy(topic);
    setError("");
    try {
      const res = await post<{ topic: string; challenges: Challenge[] }>("/api/challenges/generate", { topic });
      setSets((s) => ({ ...s, [topic]: res.challenges }));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function submit(topic: string, item: Challenge) {
    const choice = choices[item.id];
    if (choice === undefined) return;
    setBusy(`answer-${item.id}`);
    setError("");
    try {
      const updated = await post<Challenge>(`/api/challenges/${item.id}/answer`, { choice });
      setSets((s) => ({ ...s, [topic]: (s[topic] ?? []).map((c) => (c.id === item.id ? updated : c)) }));
      setChoices((current) => {
        const next = { ...current };
        delete next[item.id];
        return next;
      });
      loadOverview().catch(() => {});
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  const graded = overview?.challenges.reduce((n, c) => n + c.graded, 0) ?? 0;
  const challengeSum = overview?.challenges.reduce((n, c) => n + (c.average ?? 0) * c.graded, 0) ?? 0;
  const challengeAvg = graded ? Math.round((challengeSum / graded) * 10) / 10 : null;
  const sections = overview ? Object.values(overview.fundamentals.by_section) : [];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
      <Heading label="Progress report" title="How you're doing" />

      <div className="row wrap" role="tablist" aria-label="Progress views">
        {(["overview", "weekly", "monthly"] as const).map((item) => (
          <button
            key={item}
            role="tab"
            aria-selected={tab === item}
            className={`btn btn-small ${tab === item ? "btn-primary" : ""}`}
            onClick={() => setTab(item)}
          >
            {item === "overview" ? "Overview" : item === "weekly" ? "Weekly Review" : "Monthly Review"}
          </button>
        ))}
      </div>

      {error && <div className="error">{error}</div>}
      {!overview && !error && <div className="muted">Loading your report...</div>}

      {tab === "weekly" && <ReviewPanel review={weekly} onNavigate={onNavigate} />}
      {tab === "monthly" && <ReviewPanel review={monthly} onNavigate={onNavigate} />}

      {tab === "overview" && overview && (
        <>
          <div className="bento">
            <Tile label="Interview readiness" value={overview.readiness === null ? "—" : `${overview.readiness}%`} sub="Average of scored answers and mock interviews." tone="sky" />
            <Tile label="Coding solved" value={`${overview.coding.solved}/${overview.coding.total}`} sub={`${overview.coding.attempted} attempted so far.`} tone="teal" />
            <Tile label="Fundamentals solved" value={`${overview.fundamentals.solved}/${overview.fundamentals.total}`} sub="DBMS, OS, networks, OOP, system design." tone="teal" />
            <Tile label="Questions solved" value={`${overview.aptitude.solved}/${overview.aptitude.total}`} sub={`${overview.aptitude.attempted} attempted · Aptitude and reasoning.`} onOpen={() => onNavigate("questions")} />
            <Tile label="Challenge score" value={challengeAvg === null ? "—" : `${challengeAvg}/10`} sub={`${graded} challenge${graded === 1 ? "" : "s"} answered.`} tone="coral" />
          </div>

          <section className="card" style={{ gap: 18 }}>
            <div className="label">Where you stand</div>
            <div className="row wrap" style={{ gap: 32, justifyContent: "space-around", alignItems: "center" }}>
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
                <Donut
                  segments={[{ value: overview.readiness ?? 0, color: COLORS.sky }]}
                  center={overview.readiness === null ? "—" : `${overview.readiness}%`}
                  sub="Interview"
                />
              </div>
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
                <Donut
                  segments={[{ value: overview.coding.solved, color: COLORS.teal }]}
                  center={`${overview.coding.solved}/${overview.coding.total}`}
                  sub="Coding"
                />
              </div>
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
                <Donut
                  segments={[{ value: overview.fundamentals.solved, color: COLORS.violet }]}
                  center={`${overview.fundamentals.solved}/${overview.fundamentals.total}`}
                  sub="Fundamentals"
                />
              </div>
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
                <Donut
                  segments={[{ value: overview.aptitude.solved, color: COLORS.amber }]}
                  center={`${overview.aptitude.solved}/${overview.aptitude.total}`}
                  sub="Aptitude"
                />
              </div>
            </div>
          </section>

          <div className="bento">
            <section className="card span-2" style={{ gap: 12 }}>
              <div className="label">Last 10 interview scores</div>
              <div className="muted" style={{ fontSize: 13 }}>Each bar is one interview answer or mock-interview score, out of 10. Red means under 6.</div>
              {overview.interview.recent_scores.length === 0 ? (
                <div className="muted">No interview scores yet. Finish an interview to see your scores here.</div>
              ) : (
                <MiniBars
                  items={overview.interview.recent_scores.map((score, i) => ({
                    label: `${i + 1}`,
                    value: score,
                    title: `${score}/10`,
                    color: score < 6 ? COLORS.coral : COLORS.sky,
                  }))}
                  max={10}
                  height={150}
                />
              )}
            </section>

            <section className="card" style={{ gap: 12 }}>
              <div className="row row-between wrap">
                <span className="label">Consistency and learning activity</span>
                <span className="muted" style={{ fontSize: 12 }}>Last 28 days</span>
              </div>
              <div className="row wrap" style={{ gap: 8 }}>
                <span className="chip">{overview.consistency.weekly_active_days} active this week</span>
                <span className="chip">{overview.consistency.streak_days}-day streak</span>
                <span className="chip">{overview.consistency.longest_streak_days}-day best</span>
              </div>
              <ActivityGrid days={overview.consistency.activity_calendar} />
            </section>
          </div>

          <div className="bento">
            {[{ label: "Weekly score", review: weekly, tab: "weekly" as const }, { label: "Monthly progress", review: monthly, tab: "monthly" as const }].map(({ label, review, tab: targetTab }) => (
              <section className="card" key={label} style={{ gap: 8 }}>
                <div className="label">{label}</div>
                <div className="h" style={{ fontSize: 30 }}>{review?.score == null ? "Not measured yet" : `${review.score}/100`}</div>
                {review?.score != null && <ProgressLine value={review.score} max={100} color={COLORS.sky} />}
                <div className="muted" style={{ fontSize: 13 }}>{review?.priorities[0] ?? "Complete an activity to establish a measured baseline."}</div>
                <button className="btn btn-small" onClick={() => setTab(targetTab)} style={{ alignSelf: "flex-start" }}>Open review</button>
              </section>
            ))}
          </div>

          <section className="card" style={{ gap: 14 }}>
            <div className="label">Fundamentals by topic</div>
            {sections.length === 0 && <div className="muted">No fundamentals practice yet.</div>}
            {sections.map((section) => (
              <div key={section.label} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div className="row row-between" style={{ fontSize: 14 }}>
                  <span>{section.label}</span>
                  <strong>{section.solved}/{section.total}</strong>
                </div>
                <ProgressLine value={section.solved} max={section.total || 1} color={COLORS.violet} />
              </div>
            ))}
          </section>

          <section className="card" style={{ gap: 12 }}>
            <div className="label">Recent activity</div>
            {overview.recent_activity.length === 0 ? (
              <div className="muted">Practice activity will appear here as you use Clarivox.</div>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                  <thead>
                    <tr style={{ textAlign: "left" }}>
                      <th style={headStyle}>Title</th>
                      <th style={headStyle}>Type</th>
                      <th style={headStyle}>Status</th>
                      <th style={headStyle}>Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.recent_activity.map((item, index) => (
                      <tr key={`${item.type}-${item.at}-${index}`} style={{ borderTop: "1px solid var(--line)" }}>
                        <td style={cellStyle}>{item.title}</td>
                        <td style={{ ...cellStyle, color: "var(--muted)" }}>{item.type}</td>
                        <td style={cellStyle}>
                          <span style={{ color: item.solved ? COLORS.green : COLORS.amber, fontWeight: 600 }}>
                            {item.solved ? "Solved" : "Attempted"}
                          </span>
                        </td>
                        <td style={{ ...cellStyle, color: "var(--muted)" }}>{new Date(item.at).toLocaleDateString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card" style={{ gap: 14 }}>
            <div className="label">Your topics</div>
            <div className="muted" style={{ fontSize: 13 }}>
              Each topic shows your scores so far and what to improve. Challenges are multiple-choice questions with explanations.
            </div>
            {topics.length === 0 && (
              <div className="muted">Nothing here yet. Answer an interview question, finish a mock interview, or open a fundamentals topic to start.</div>
            )}
            {topics.map((topic) => {
              const interview = overview.interview.topics.find((t) => t.topic === topic);
              const fund = sections.find((s) => s.label === topic);
              const chall = overview.challenges.find((c) => c.topic === topic);
              const fb = insights?.topics.find((t) => t.topic === topic);
              const set = sets[topic] ?? [];
              const isOpen = openTopic === topic;
              const weak = (interview && interview.average < 6) || (chall?.average != null && chall.average < 6);
              return (
                <div key={topic} style={{ borderTop: "1px solid var(--line)", paddingTop: 14, display: "flex", flexDirection: "column", gap: 10 }}>
                  <div className="row row-between wrap" style={{ gap: 10 }}>
                    <span className="h" style={{ fontSize: 17, color: weak ? "var(--bad)" : undefined }}>{topic}</span>
                    <span className="muted" style={{ fontSize: 13 }}>
                      {fund && <>Fundamentals {fund.solved}/{fund.total} · </>}
                      {interview && <>Interview {interview.average}/10 · </>}
                      Challenges {chall?.average != null ? `${chall.average}/10` : "not started"}
                    </span>
                  </div>

                  {interview && <ProgressLine value={interview.average} max={10} color={interview.average < 6 ? COLORS.coral : COLORS.teal} />}

                  {fb && (
                    <>
                      <div style={{ fontSize: 14, lineHeight: 1.6 }}>{fb.summary}</div>
                      {fb.strengths.length > 0 && (
                        <div className="muted" style={{ fontSize: 13 }}>
                          <strong style={{ color: "var(--good)" }}>Doing well:</strong> {fb.strengths.join("; ")}
                        </div>
                      )}
                      {fb.improve.length > 0 && (
                        <div style={{ fontSize: 13 }}>
                          <strong>How to improve</strong>
                          <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
                            {fb.improve.map((step, i) => <li key={i}>{step}</li>)}
                          </ul>
                        </div>
                      )}
                    </>
                  )}

                  <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                    <button
                      className="btn btn-small btn-primary"
                      onClick={() => (isOpen ? setOpenTopic(null) : openChallenges(topic))}
                      disabled={busy === topic}
                    >
                      {isOpen ? "Hide challenges" : "Challenges"}
                    </button>
                    <button className="btn btn-small" onClick={() => onPractise(topic)}>Practise {topic}</button>
                  </div>

                  {isOpen && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 12, background: "var(--surface-2)", borderRadius: 12, padding: 14 }}>
                      {busy === topic && <div className="muted">Loading...</div>}
                      {!busy && set.length === 0 && (
                        <div className="muted" style={{ fontSize: 13 }}>
                          Get five multiple-choice questions on {topic}, each with four options and an explanation.
                        </div>
                      )}
                      {!busy && set.length > 0 && set.every((c) => c.graded) && (
                        <div className="muted" style={{ fontSize: 13 }}>
                          This set is done. Get five new questions to keep practising.
                        </div>
                      )}
                      {!busy && (set.length === 0 || set.every((c) => c.graded)) && (
                        <div>
                          <button className="btn btn-small btn-primary" onClick={() => getNewSet(topic)}>
                            {set.length === 0 ? "Get 5 challenges" : "Get 5 new challenges"}
                          </button>
                        </div>
                      )}
                      {set.map((item, n) => (
                        <div key={item.id} style={{ display: "flex", flexDirection: "column", gap: 8, borderTop: n ? "1px solid var(--line)" : undefined, paddingTop: n ? 12 : 0 }}>
                          <div className="row row-between wrap">
                            <span className="muted" style={{ fontSize: 12 }}>Challenge {n + 1}</span>
                            {item.graded && <span>{item.score}/10</span>}
                          </div>
                          <div style={{ fontSize: 14, lineHeight: 1.6 }}>{item.question}</div>
                          {item.options.length > 0 && (
                            <>
                              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                                {item.options.map((option, optionIndex) => {
                                  const selected = choices[item.id] === optionIndex;
                                  const correct = item.graded && item.correct_option === optionIndex;
                                  const incorrect = item.graded && item.selected_option === optionIndex && !correct;
                                  return (
                                    <button
                                      key={optionIndex}
                                      type="button"
                                      disabled={item.graded || busy === `answer-${item.id}`}
                                      onClick={() => setChoices((current) => ({ ...current, [item.id]: optionIndex }))}
                                      style={{
                                        width: "100%",
                                        textAlign: "left",
                                        padding: "10px 12px",
                                        borderRadius: 10,
                                        border: `1px solid ${correct ? "var(--good)" : incorrect ? "var(--bad-strong)" : selected ? "var(--sky)" : "var(--line)"}`,
                                        background: selected ? "var(--msg-user-bg)" : "var(--surface-2)",
                                        color: correct ? "var(--good)" : incorrect ? "var(--bad)" : "var(--fg-soft)",
                                        font: "inherit",
                                        cursor: item.graded ? "default" : "pointer",
                                      }}
                                    >
                                      <strong>{String.fromCharCode(65 + optionIndex)}.</strong> {option}
                                    </button>
                                  );
                                })}
                              </div>
                              {!item.graded && (
                                <div>
                                  <button
                                    className="btn btn-small"
                                    onClick={() => submit(topic, item)}
                                    disabled={busy === `answer-${item.id}` || choices[item.id] === undefined}
                                  >
                                    {busy === `answer-${item.id}` ? "Checking..." : "Submit answer"}
                                  </button>
                                </div>
                              )}
                            </>
                          )}
                          {item.options.length === 0 && item.graded && (
                            <div className="muted" style={{ fontSize: 13 }}>Your previous answer: {item.answer}</div>
                          )}
                          {item.graded && (
                            <div className="notice" style={{ fontSize: 13, lineHeight: 1.6 }}>
                              <div><strong>Feedback:</strong> {item.feedback}</div>
                              {item.explanation && <div style={{ marginTop: 6 }}><strong>Explanation:</strong> {item.explanation}</div>}
                              {item.ideal && <div style={{ marginTop: 6 }}><strong>Ideal answer:</strong> {item.ideal}</div>}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </section>
        </>
      )}
    </div>
  );
}