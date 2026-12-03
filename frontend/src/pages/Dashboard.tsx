import { useEffect, useState } from "react";
import { del, errorMessage, get, patch, post } from "../api";
import type { PageId } from "../components/Layout";
import { todayString } from "../components/Shell";
import { usePracticeSummary } from "../components/PracticeSummary";
import ProgressRing from "../components/ProgressRing";
import type { Overview } from "./Report";
import "../home.css";

type Task = { id: number; day: string; text: string; done: boolean };
type Job = {
  id: number;
  company: string;
  role: string;
  status: string;
  match_score: number | null;
  created_at: string;
  applied_at: string | null;
  interview_at: string | null;
};
type Progress = {
  total_answers: number;
  mock_interviews: number;
  practice_days: number;
  streak_days: number;
  longest_streak_days: number;
  weekly_active_days: number;
  activity_calendar: { day: string; active: boolean }[];
  streak_notice: string;
  weak_topics: string[];
  topics: { topic: string; answers: number; average: number }[];
};
type Insight = {
  overall: string;
  topics: { topic: string; summary: string; strengths: string[]; improve: string[]; practise_next: string }[];
  repeated_feedback: { feedback: string; count: number; topics: string[] }[];
};
type Recommendation = {
  area: "coding" | "fundamentals" | "aptitude" | "interview";
  topic: string;
  title: string;
  reason: string;
  section?: string;
};
type DailyPlan = { recommendations: Recommendation[]; message: string; day?: string; generated_at?: string };
type PeriodPreview = { score: number | null; priorities: string[]; has_sufficient_activity: boolean };

const JOB_COLUMNS = ["saved", "applied", "interview", "offer"] as const;
const RING = 2 * Math.PI * 52;
const WEEKDAY_LABELS = ["M", "T", "W", "Thu", "F", "S", "Su"] as const;

function currentWeekDates(today: string): string[] {
  const localToday = new Date(`${today}T12:00:00`);
  const monday = new Date(localToday);
  monday.setDate(localToday.getDate() - ((localToday.getDay() + 6) % 7));

  return WEEKDAY_LABELS.map((_, index) => {
    const day = new Date(monday);
    day.setDate(monday.getDate() + index);
    return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
  });
}

function currentWeekActivity(calendar: Progress["activity_calendar"], today: string) {
  const activeByDay = new Map(calendar.map(({ day, active }) => [day, active]));
  return currentWeekDates(today).map((day) => ({ day, active: activeByDay.get(day) ?? false }));
}

function currentWeekCodeActivity(activity: { day: string; attempts: number }[], today: string) {
  const attemptsByDay = new Map(activity.map(({ day, attempts }) => [day, attempts]));
  return currentWeekDates(today).map((day) => ({ day, attempts: attemptsByDay.get(day) ?? 0 }));
}

function formatShortDate(value: string | null): string {
  if (!value) return "Not recorded";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? "Not recorded"
    : new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(parsed);
}

export default function Dashboard({
  onPractise,
  onPractiseFundamentals,
  onNavigate,
  onOpenProgress,
  onInterview,
}: {
  onPractise: (topic: string) => void;
  onPractiseFundamentals: (section: string) => void;
  onNavigate: (p: PageId) => void;
  onOpenProgress: (tab: "overview" | "weekly" | "monthly") => void;
  onInterview: (mode: "text" | "voice" | "face", topics?: string[]) => void;
}) {
  const [progress, setProgress] = useState<Progress | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [memory, setMemory] = useState("");
  const [overview, setOverview] = useState<Overview | null>(null);
  const [insights, setInsights] = useState<Insight | null>(null);
  const [dailyPlan, setDailyPlan] = useState<DailyPlan | null>(null);
  const [weeklyReview, setWeeklyReview] = useState<PeriodPreview | null>(null);
  const [monthlyReview, setMonthlyReview] = useState<PeriodPreview | null>(null);
  const [planBusy, setPlanBusy] = useState(false);
  const [addingRecommendation, setAddingRecommendation] = useState<string | null>(null);
  const [deletingTask, setDeletingTask] = useState<number | null>(null);
  const [loadingJobs, setLoadingJobs] = useState(true);
  const [practiceLoading, setPracticeLoading] = useState(true);
  const [error, setError] = useState("");
  const [insightError, setInsightError] = useState("");
  const [practiceError, setPracticeError] = useState("");
  const practice = usePracticeSummary(
    0,
    (e) => setPracticeError(errorMessage(e)),
    () => setPracticeLoading(false),
  );

  useEffect(() => {
    const progressParams = new URLSearchParams({
      today: todayString(),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    }).toString();
    get<{ progress: Progress }>(`/api/dashboard?${progressParams}`)
      .then((d) => setProgress(d.progress))
      .catch((e) => setError(errorMessage(e)));
    get<Task[]>(`/api/plan?day=${todayString()}`).then(setTasks).catch((e) => setError(errorMessage(e)));
    get<Overview>(`/api/progress/overview?${progressParams}`).then(setOverview).catch((e) => setError(errorMessage(e)));
    get<PeriodPreview>(`/api/progress/weekly?${progressParams}`).then(setWeeklyReview).catch((e) => setError(errorMessage(e)));
    get<PeriodPreview>(`/api/progress/monthly?${progressParams}`).then(setMonthlyReview).catch((e) => setError(errorMessage(e)));
    get<Job[]>("/api/jobs")
      .then(setJobs)
      .catch((e) => setError(errorMessage(e)))
      .finally(() => setLoadingJobs(false));
    get<{ chat_summary: string }>("/api/account")
      .then((a) => setMemory(a.chat_summary))
      .catch((e) => setError(errorMessage(e)));
    get<Insight>("/api/progress/insights")
      .then(setInsights)
      .catch((e) => setInsightError(errorMessage(e)));
  }, []);

  async function toggleTask(task: Task) {
    try {
      const updated = await patch<Task>(`/api/plan/tasks/${task.id}`, { done: !task.done });
      setTasks((list) => list.map((t) => (t.id === task.id ? updated : t)));
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function removeTask(task: Task) {
    setDeletingTask(task.id);
    setError("");
    try {
      await del(`/api/plan/tasks/${task.id}`);
      setTasks((list) => list.filter((item) => item.id !== task.id));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setDeletingTask(null);
    }
  }

  async function generateDailyPlan() {
    setPlanBusy(true);
    setError("");
    try {
      setDailyPlan(await post<DailyPlan>("/api/progress/daily-plan", {
        day: todayString(),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
        force_refresh: Boolean(dailyPlan),
      }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPlanBusy(false);
    }
  }

  async function addRecommendation(recommendation: Recommendation) {
    const key = `${recommendation.area}:${recommendation.topic}`;
    setAddingRecommendation(key);
    setError("");
    try {
      const task = await post<Task>("/api/plan/tasks", {
        day: todayString(),
        text: recommendation.title,
      });
      setTasks((list) => [...list, task]);
      setDailyPlan((plan) => plan
        ? { ...plan, recommendations: plan.recommendations.filter((item) => `${item.area}:${item.topic}` !== key) }
        : plan);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setAddingRecommendation(null);
    }
  }

  function openRecommendation(recommendation: Recommendation) {
    if (recommendation.area === "fundamentals" && recommendation.section) {
      onPractiseFundamentals(recommendation.section);
    } else if (recommendation.area === "coding") {
      onNavigate("code");
    } else if (recommendation.area === "aptitude") {
      onNavigate("questions");
    } else {
      onPractise(recommendation.topic);
    }
  }

  const doneCount = tasks.filter((t) => t.done).length;
  const remaining = tasks.length - doneCount;
  const pct = tasks.length ? Math.round((doneCount / tasks.length) * 100) : 0;
  const readiness = progress?.topics.length
    ? Math.round((progress.topics.reduce((s, t) => s + t.average * t.answers, 0)
      / progress.topics.reduce((s, t) => s + t.answers, 0)) * 10)
    : null;
  const streak = progress?.streak_days ?? 0;

  const dateText = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "short" })
    .format(new Date(`${todayString()}T12:00:00`))
    .toUpperCase();


  const openJobs = jobs.filter((j) => j.status !== "rejected").length;
  const upcomingInterviews = jobs
    .filter((job) => job.interview_at && new Date(job.interview_at).getTime() >= Date.now())
    .sort((a, b) => new Date(a.interview_at ?? "").getTime() - new Date(b.interview_at ?? "").getTime());
  const weakPracticeTopics = practice?.oa.by_topic?.filter((item) => item.attempted >= 3 && (item.accuracy ?? 100) < 60) ?? [];
  const aptitudeTopics = [...(practice?.oa.by_topic ?? [])]
    .filter((item) => item.attempted > 0)
    .sort((a, b) => b.attempted - a.attempted || a.topic.localeCompare(b.topic))
    .slice(0, 3);
  const aptitudeReview = practice?.wrong_items.filter((item) => item.kind === "oa").slice(0, 2) ?? [];
  const weakestInterviewTopic = (progress?.topics ?? [])
    .filter((item) => item.average < 6)
    .sort((a, b) => a.average - b.average)[0];
  const weakestFundamentals = Object.entries(practice?.fundamentals.by_section ?? {})
    .find(([, section]) => section.weak);
  const focus = weakestInterviewTopic
    ? {
      title: `Practice ${weakestInterviewTopic.topic}`,
      detail: `Your recorded average is ${weakestInterviewTopic.average}/10 across ${weakestInterviewTopic.answers} ${weakestInterviewTopic.answers === 1 ? "answer" : "answers"}.`,
      action: "Practise topic",
      run: () => onPractise(weakestInterviewTopic.topic),
    }
    : weakestFundamentals
      ? {
        title: `Review ${weakestFundamentals[1].label}`,
        detail: `${weakestFundamentals[1].accuracy}% accuracy across ${weakestFundamentals[1].attempted} attempts.`,
        action: "Practise subject",
        run: () => onPractiseFundamentals(weakestFundamentals[0]),
      }
      : weakPracticeTopics[0]
        ? {
          title: `Revisit ${weakPracticeTopics[0].topic}`,
          detail: `${weakPracticeTopics[0].accuracy}% accuracy across ${weakPracticeTopics[0].attempted} attempts.`,
          action: "Practise questions",
          run: () => onNavigate("questions"),
        }
        : null;
  const thisWeek = currentWeekActivity(progress?.activity_calendar ?? [], todayString());
  const activeThisWeek = thisWeek.filter((day) => day.active).length;
  const thisWeekCoding = currentWeekCodeActivity(practice?.weekly_code_activity ?? [], todayString());
  const recentPractice = [
    ...(practice?.recent_code.slice(0, 2).map((item) => ({
      title: item.title,
      when: formatShortDate(item.last_attempted_at),
    })) ?? []),
    ...(practice?.recent_fundamentals.slice(0, 2).map((item) => ({
      title: item.topic,
      when: formatShortDate(item.last_practiced_at),
    })) ?? []),
  ].slice(0, 3);
  const readinessFor = (pattern: RegExp) => {
    const matching = progress?.topics.filter((item) => pattern.test(item.topic)) ?? [];
    return matching.length
      ? Math.round(matching.reduce((sum, item) => sum + item.average * item.answers, 0)
        / matching.reduce((sum, item) => sum + item.answers, 0) * 10)
      : null;
  };
  const technicalReadiness = readinessFor(/dsa|data structure|algorithm|system design|dbms|operating system|computer network|\bos\b|\bcn\b|\boop\b|database|java|python|coding|programming|machine learning|\bai\b/i);
  const motivationalMessage = doneCount > 0
    ? `You completed ${doneCount} ${doneCount === 1 ? "task" : "tasks"} today. Keep the momentum going.`
    : streak > 0
      ? `Your ${streak}-day practice streak is real progress. One focused session keeps it moving.`
      : progress?.total_answers || progress?.mock_interviews
        ? `You have completed ${progress.total_answers} interview answers and ${progress.mock_interviews} mock interviews. Build on that experience today.`
        : "A small, focused practice session is a good place to start.";

  return (
    <div className="dashboard-page" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {error && <div className="error">{error}</div>}
      {practiceError && <div className="error">Practice summary: {practiceError}</div>}
      {practiceLoading && <div className="card muted">Loading practice metrics...</div>}

      <div className="bento">
        {/* Hero: today's plan */}
        <section className="card dash-hero">
          <div className="hero-top">
            <div>
              <div className="label">Today, {dateText}</div>
              <h1 className="hero-title">
                {tasks.length === 0
                  ? "Make today count."
                  : remaining === 0
                    ? "Today's plan is done."
                    : `${remaining} ${remaining === 1 ? "task" : "tasks"} left for today.`}
              </h1>
              <p className="dash-motivation">{motivationalMessage}</p>
            </div>
            <div className="ring-wrap">
              <svg viewBox="0 0 120 120" aria-hidden="true">
                <circle cx="60" cy="60" r="52" fill="none" stroke="var(--track)" strokeWidth="8" />
                <circle
                  cx="60"
                  cy="60"
                  r="52"
                  fill="none"
                  stroke="var(--sky)"
                  strokeWidth="8"
                  strokeLinecap="round"
                  strokeDasharray={RING}
                  strokeDashoffset={RING * (1 - pct / 100)}
                />
              </svg>
              <div className="ring-label">{tasks.length ? `${pct}%` : "—"}</div>
            </div>
          </div>

          <div className="hero-context">
            <section className="hero-context-panel">
              <div className="label">Suggested focus</div>
              {focus ? (
                <>
                  <div className="hero-focus-title">{focus.title}</div>
                  <div className="muted" style={{ fontSize: 12, lineHeight: 1.5 }}>{focus.detail}</div>
                  <button className="btn btn-small" onClick={focus.run}>{focus.action}</button>
                </>
              ) : (
                <div className="dash-empty">
                  {progress?.total_answers || progress?.mock_interviews || practice?.code.attempted || practice?.fundamentals.attempted || practice?.oa.attempted
                    ? "No weak area stands out from your recorded practice yet. Keep practising to build a clearer picture."
                    : "Complete a few practice activities and your dashboard will highlight a focus area from your results."}
                </div>
              )}
              <div className="hero-mini-stats">
                <div><strong>{progress ? progress.total_answers : "—"}</strong><small>Answers scored</small></div>
                <div><strong>{progress ? progress.mock_interviews : "—"}</strong><small>Mock interviews</small></div>
                <div><strong>{practice ? practice.code.correct : "—"}</strong><small>Coding solved</small></div>
                <div><strong>{progress ? `${progress.streak_days}d` : "—"}</strong><small>Current streak</small></div>
              </div>
            </section>

            <section className="hero-context-panel">
              <div className="row row-between">
                <div className="label">Practice this week</div>
                <span className="muted" style={{ fontSize: 11 }}>{activeThisWeek}/7 days</span>
              </div>
              <div className="hero-week" aria-label="Practice activity Monday through Sunday">
                {thisWeek.map((day, index) => {
                  const label = WEEKDAY_LABELS[index];
                  const status = day.active ? "practiced" : day.day > todayString() ? "upcoming" : "no activity";
                  return (
                    <div className="hero-week-day" key={day.day} title={`${day.day} · ${status}`}>
                      <span className="hero-week-bar"><i className={day.active ? "active" : ""} /></span>
                      <span>{label}</span>
                    </div>
                  );
                })}
              </div>
              <div className="label" style={{ marginTop: 4 }}>Recent practice</div>
              {recentPractice.length ? (
                <div className="hero-recent">
                  {recentPractice.map((item, index) => (
                    <div className="hero-recent-row" key={`${item.title}-${index}`}>
                      <span>{item.title}</span><small>{item.when}</small>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="muted" style={{ fontSize: 11 }}>No recent coding or fundamentals activity.</div>
              )}
            </section>
          </div>

          <div className="hero-task-section">
            <div className="row row-between wrap">
              <div>
                <div className="label">Today's tasks</div>
                <div className="muted" style={{ fontSize: 11 }}>
                  {tasks.length ? `${doneCount} of ${tasks.length} completed` : "Your scheduled tasks will appear here."}
                </div>
              </div>
              <button className="btn btn-small" onClick={() => onNavigate("plan")}>Manage plan</button>
            </div>
            <div className="task-list">
              {tasks.map((task) => (
                <div key={task.id} className={`task-row ${task.done ? "done" : ""}`}>
                  <button
                    className={`check ${task.done ? "done" : ""}`}
                    onClick={() => toggleTask(task)}
                    aria-label={`Mark ${task.text} ${task.done ? "incomplete" : "complete"}`}
                  />
                  <span>{task.text}</span>
                  <button
                    className="btn btn-small"
                    onClick={() => removeTask(task)}
                    disabled={deletingTask === task.id}
                    aria-label={`Delete task ${task.text}`}
                  >
                    {deletingTask === task.id ? "Deleting..." : "Delete"}
                  </button>
                </div>
              ))}
              {tasks.length === 0 && <div className="dash-empty">No tasks scheduled for today. Generate a personalized mission or add tasks from your Plan.</div>}
            </div>
          </div>

          <div className="hero-actions">
            <button className="btn btn-small" onClick={generateDailyPlan} disabled={planBusy}>
              {planBusy ? "Generating..." : dailyPlan ? "Refresh today's mission" : "Generate today's mission"}
            </button>
            <button className="btn btn-lg" onClick={() => onNavigate("plan")}>Reschedule</button>
          </div>
          {dailyPlan && (
            <div className="daily-mission">
              <div className="row row-between">
                <div>
                  <div className="label">Personalized daily mission</div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    Based on your resume, saved goals, and recorded practice.
                  </div>
                </div>
                <span className="chip">{dailyPlan.recommendations.length} recommendations</span>
              </div>
              {dailyPlan.recommendations.map((recommendation) => {
                const key = `${recommendation.area}:${recommendation.topic}`;
                return (
                  <div key={key} className="mission-row">
                    <div className="mission-copy">
                      <strong>{recommendation.title}</strong>
                      <span className="muted">{recommendation.reason}</span>
                    </div>
                    <div className="mission-actions">
                      <button className="btn btn-small" onClick={() => openRecommendation(recommendation)}>
                        Practice
                      </button>
                      <button
                        className="btn btn-small"
                        disabled={addingRecommendation === key}
                        onClick={() => addRecommendation(recommendation)}
                      >
                        {addingRecommendation === key ? "Adding..." : "Add to plan"}
                      </button>
                    </div>
                  </div>
                );
              })}
              {dailyPlan.recommendations.length === 0 && (
                <div className="dash-empty">{dailyPlan.message || "No recommendations are available from the current activity."}</div>
              )}
            </div>
          )}
        </section>

        {/* Readiness */}
        <section className="card dashboard-readiness-card">
          <div className="label">Interview readiness</div>
          <div className="big-num">{readiness === null ? "—" : `${readiness}%`}</div>
          <div className="muted" style={{ fontSize: 12 }}>
            {readiness === null ? "Readiness appears after scored interview answers." : "Weighted average of your recorded interview scores."}
          </div>
          <div className="readiness-dimensions">
            {[
              { label: "Technical knowledge", value: technicalReadiness },
              { label: "Problem-solving", value: readinessFor(/problem.?solv|reasoning/i) },
              { label: "Communication", value: readinessFor(/communication|speaking|verbal/i) },
              { label: "Behavioral", value: readinessFor(/behavior|hr interview/i) },
            ].map((dimension) => (
              <div className="row row-between readiness-dimension" key={dimension.label}>
                <span>{dimension.label}</span>
                <span className="muted">{dimension.value === null ? "Not evaluated" : `${dimension.value}%`}</span>
              </div>
            ))}
          </div>
          <div className="bars">
            {(progress?.topics ?? []).slice(0, 3).map((t) => (
              <div key={t.topic} className="bar-row">
                <span>{t.topic}</span>
                <div className="bar">
                  <span className={t.average < 6 ? "coral" : ""} style={{ width: `${Math.min(t.average * 10, 100)}%` }} />
                </div>
                <strong>{t.average}/10</strong>
              </div>
            ))}
            {(progress?.topics.length ?? 0) === 0 && (
              <div className="muted" style={{ fontSize: 13 }}>Answer a question to see your topic bars.</div>
            )}
          </div>
        </section>

        {/* Streak */}
        <section className="card dashboard-streak-card">
          <div className="label">Practice streak</div>
          <div className="big-num">
            {streak} <span style={{ fontSize: 22, color: "var(--muted)" }}>days</span>
          </div>
          <div className="squares20">
            {(progress?.activity_calendar ?? []).map((day) => {
              const date = new Date(`${day.day}T12:00:00`);
              const dateLabel = new Intl.DateTimeFormat("en-GB", {
                day: "numeric",
                month: "short",
              }).format(date);
              return (
                <div
                  key={day.day}
                  className="streak-day"
                  title={`${dateLabel}${day.active ? " · practiced" : ""}`}
                >
                  <span className={`sq ${day.active ? "on" : ""}`} />
                  <small>{dateLabel}</small>
                </div>
              );
            })}
          </div>
          {progress && (
            <div className="streak-stats">
              <span><strong>{progress.longest_streak_days}</strong><small>Longest</small></span>
              <span><strong>{progress.practice_days}</strong><small>Practice days</small></span>
              <span><strong>{activeThisWeek}/7</strong><small>This week</small></span>
            </div>
          )}
          {progress && (
            <div className="notice" style={{ fontSize: 13, lineHeight: 1.5 }}>
              {progress.streak_notice}
            </div>
          )}
        </section>

        {/* Coding: ring */}
        {practice && (
          <ProgressRing
            bucket={practice.code}
            title="Coding progress"
            className="dashboard-coding-card"
            footer={
              <div className="dashboard-detail">
                <div className="row row-between"><span className="muted">Total problems solved</span><strong>{practice.code.correct}</strong></div>
                <div className="weekly-bars" aria-label="Coding attempts Monday through Sunday">
                  {thisWeekCoding.map((day, index) => (
                    <span
                      key={day.day}
                      className="weekly-bar-wrap"
                      title={`${day.day}: ${day.attempts} attempts`}
                    >
                      <i style={{ height: `${Math.max(day.attempts ? Math.min(day.attempts * 8, 36) : 3, 3)}px` }} />
                      <small>{WEEKDAY_LABELS[index]}</small>
                    </span>
                  ))}
                </div>
                <div className="label" style={{ marginTop: 6 }}>Recent activity</div>
                {practice.recent_code.length === 0 && <div className="muted">Run a problem to see recent activity.</div>}
                {practice.recent_code.slice(0, 2).map((item) => (
                  <div className="row row-between" key={item.item_id}>
                    <span className="muted">{item.title}</span>
                    <span className={item.solved ? "activity-good" : "activity-warn"}>{item.solved ? "Solved" : `${item.attempts} tries`}</span>
                  </div>
                ))}
                <div className="row row-between"><span className="muted">Problems to revisit</span><strong>{practice.wrong_items.filter((item) => item.kind === "code").length}</strong></div>
              </div>
            }
          />
        )}

        {/* Job pipeline */}
        <section className="card card-clickable dashboard-job-card" onClick={() => onNavigate("jobs")}>
          <div className="row row-between">
            <span className="h" style={{ fontSize: 17 }}>Job pipeline</span>
            <span style={{ color: "var(--sky)", fontSize: 13 }}>{openJobs} open</span>
          </div>
          <div
            className="job-funnel"
            role="img"
            aria-label={`Applications by stage: ${JOB_COLUMNS.map((stage) => `${stage}, ${jobs.filter((job) => job.status === stage).length}`).join("; ")}`}
          >
            {JOB_COLUMNS.map((stage, index) => {
              const stageCount = jobs.filter((job) => job.status === stage).length;
              return (
                <div key={stage} className={`job-funnel-stage funnel-${stage}`} style={{ width: `${100 - index * 17}%` }}>
                  <span>{stage}</span>
                  <strong>{stageCount}</strong>
                </div>
              );
            })}
          </div>
          <div className="jobs-grid">
            {JOB_COLUMNS.map((s) => {
              const items = jobs.filter((j) => j.status === s);
              return (
                <div key={s} style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
                  <div className="label" style={{ color: s === "interview" ? "var(--sky)" : undefined }}>{s}</div>
                  {items.slice(0, 2).map((j) => (
                    <div key={j.id} className={`job-chip ${s === "interview" ? "hot" : ""}`}>
                      <span className="company-avatar" aria-hidden="true">{j.company.trim().slice(0, 2).toUpperCase()}</span>
                      <span className="job-company-name">{j.company}</span>
                      <small>{s === "applied" ? `Applied ${formatShortDate(j.applied_at)}` : j.role}</small>
                      {s === "interview" && <small>{j.interview_at ? `Interview ${formatShortDate(j.interview_at)}` : "Date not recorded"}</small>}
                    </div>
                  ))}
                  {items.length === 0 && <div className="muted" style={{ fontSize: 12 }}>None yet</div>}
                </div>
              );
            })}
          </div>
          <div className="muted" style={{ fontSize: 12, paddingTop: 10 }}>
            {loadingJobs
              ? "Loading applications..."
              : jobs.length === 0
              ? "Save a job you're watching to track it here."
              : `${jobs.length} tracked · ${jobs.filter((j) => j.status === "applied").length} applied`}
          </div>
          {upcomingInterviews.length > 0 && (
            <div className="upcoming-interview">
              <strong>Next interview</strong>
              <span>{upcomingInterviews[0].company} · {formatShortDate(upcomingInterviews[0].interview_at)}</span>
            </div>
          )}
        </section>

        {/* Computer fundamentals ring */}
        {practice && (
          <div className="span-2 dashboard-fundamentals-slot">
            <ProgressRing
              bucket={practice.fundamentals}
              title="Computer fundamentals"
              footer={
                <div className="dashboard-detail">
                  <div className="label">Quick practice</div>
                  {["dbms", "os", "cn"].map((section) => {
                    const item = practice.fundamentals.by_section?.[section];
                    if (!item) return null;
                    return (
                      <div className="row row-between" key={section}>
                        <span>{item.label}</span>
                        <button className="btn btn-small" onClick={() => onPractiseFundamentals(section)}>Practice</button>
                      </div>
                    );
                  })}
                  <div className="label">Recently practiced</div>
                  {practice.recent_fundamentals.length === 0
                    ? <div className="muted">Your recent topics will appear here after practice.</div>
                    : practice.recent_fundamentals.slice(0, 3).map((item) => (
                      <div className="row row-between" key={item.item_id}>
                        <span>{item.topic}</span>
                        <button className="btn btn-small" onClick={() => onPractiseFundamentals(item.section)}>Practice</button>
                      </div>
                    ))}
                </div>
              }
            />
          </div>
        )}

        {/* Aptitude and reasoning (OA) ring */}
        {practice && (
          <ProgressRing
            bucket={practice.oa}
            title="Aptitude and reasoning"
            className="dashboard-compact-card dashboard-aptitude-card"
            footer={
              <div className="dashboard-detail">
                <div className="row row-between"><span className="muted">Questions attempted</span><strong>{practice.oa.attempted}</strong></div>
                <div className="row row-between"><span className="muted">Accuracy</span><strong>{practice.oa.attempted ? `${Math.round(practice.oa.correct / practice.oa.attempted * 100)}%` : "—"}</strong></div>
                <div className="label" style={{ marginTop: 6 }}>Needs more practice</div>
                {weakPracticeTopics.length === 0
                  ? <div className="muted">No weak topic identified from at least three attempts.</div>
                  : weakPracticeTopics.slice(0, 3).map((item) => (
                    <div className="row row-between" key={item.topic}>
                      <span>{item.topic} · {item.accuracy}%</span>
                      <button className="btn btn-small" onClick={() => onNavigate("questions")}>Practice</button>
                    </div>
                  ))}
                <div className="row row-between"><span className="muted">Questions to revisit</span><strong>{practice.wrong_items.filter((item) => item.kind === "oa").length}</strong></div>
                <div className="label" style={{ marginTop: 8 }}>Topic breakdown</div>
                {aptitudeTopics.length === 0
                  ? <div className="muted">Topic results will appear after you attempt questions.</div>
                  : aptitudeTopics.map((item) => (
                    <div className="topic-breakdown-item" key={item.topic}>
                      <div className="topic-breakdown-copy">
                        <span>{item.topic}</span>
                        <small className="muted">{item.attempted} attempted · {item.accuracy ?? "—"}% accuracy</small>
                      </div>
                      <div className="bar"><span style={{ width: `${item.accuracy ?? 0}%` }} /></div>
                    </div>
                  ))}
                {aptitudeReview.length > 0 && (
                  <>
                    <div className="label" style={{ marginTop: 8 }}>Review missed questions</div>
                    {aptitudeReview.map((item) => (
                      <div className="review-question" key={item.item_id}>
                        <span className="muted">{item.title}</span>
                        <button className="btn btn-small" onClick={() => onNavigate("questions")}>Review</button>
                      </div>
                    ))}
                  </>
                )}
              </div>
            }
          />
        )}

        {/* Progress: scores for every area, and the topics to work on next */}
        <section className="card dashboard-progress-card" style={{ gap: 14 }}>
          <div className="row row-between wrap">
            <div className="label">Your progress</div>
            <button className="btn btn-small" onClick={() => onOpenProgress("overview")}>Open progress</button>
          </div>
          {overview && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10 }}>
              {[
                { label: "Interview", value: overview.interview.total_answers || overview.interview.mock_interviews ? `${overview.readiness ?? "—"}%` : "—" },
                { label: "Coding solved", value: `${overview.coding.solved}/${overview.coding.total}` },
                { label: "Fundamentals solved", value: `${overview.fundamentals.solved}/${overview.fundamentals.total}` },
                { label: "Aptitude solved", value: `${overview.aptitude.solved}/${overview.aptitude.total}` },
              ].map((t) => (
                <div key={t.label} style={{ background: "var(--surface-2)", borderRadius: 10, padding: "10px 14px" }}>
                  <div className="muted" style={{ fontSize: 12 }}>{t.label}</div>
                  <div className="h" style={{ fontSize: 20 }}>{t.value}</div>
                </div>
              ))}
            </div>
          )}
          {overview && (
            <div>
              <div className="label" style={{ marginBottom: 6 }}>Topics to work on</div>
              {Object.entries(overview.fundamentals.by_section)
                .map(([section, sec]) => {
                  const c = overview.challenges.find((x) => x.topic === sec.label);
                  return { section, topic: sec.label, solved: sec.solved, total: sec.total, avg: c?.average ?? null };
                })
                .sort((a, b) => (a.avg ?? 99) - (b.avg ?? 99))
                .slice(0, 4)
                .map((row) => (
                  <div key={row.topic} className="row row-between" style={{ borderTop: "1px solid var(--line)", padding: "8px 0", gap: 10 }}>
                    <span>{row.topic}</span>
                    <span className="muted" style={{ fontSize: 13 }}>
                      {row.solved}/{row.total} solved · challenges {row.avg === null ? "not started" : `${row.avg}/10`}
                    </span>
                    <button className="btn btn-small" onClick={() => onPractiseFundamentals(row.section)}>Practise</button>
                  </div>
                ))}
            </div>
          )}
          {!overview && <div className="muted" style={{ fontSize: 13 }}>Loading your progress...</div>}
        </section>

        {/* AI memory */}
        <section className="card dashboard-compact-card dashboard-insights-card">
          <div className="label">AI learning insights</div>
          {insightError && <div className="error">{insightError}</div>}
          {insights && <div className="muted" style={{ fontSize: 13, lineHeight: 1.55 }}>{insights.overall}</div>}
          {memory && <div style={{ fontSize: 14, lineHeight: 1.6, color: "var(--fg-soft)" }}>{memory}</div>}
          {!memory && !insights && (
            <div style={{ fontSize: 14, lineHeight: 1.6, color: "var(--fg-soft)" }}>
              Your coach will build a memory from your interview and chat history.
            </div>
          )}
          {practice && (
            <div style={{ display: "grid", gap: 6, marginTop: 14, fontSize: 13 }}>
              <div className="label">Weak topics</div>
              {(progress?.weak_topics ?? []).length
                ? progress?.weak_topics.slice(0, 3).map((topic) => <div className="insight-chip" key={topic}>{topic}</div>)
                : <div className="muted">No weak interview topic identified yet.</div>}
              <div className="label" style={{ marginTop: 8 }}>Repeated feedback</div>
              {(insights?.repeated_feedback ?? []).length
                ? insights?.repeated_feedback.map((item) => (
                  <div className="insight-note" key={item.feedback}>
                    {item.feedback} <small>Repeated {item.count} times</small>
                  </div>
                ))
                : <div className="muted">No repeated low-score feedback found.</div>}
              <div className="label" style={{ marginTop: 8 }}>Next steps</div>
              {(insights?.topics ?? []).slice(0, 2).map((topic) => (
                <div className="insight-note" key={topic.topic}>
                  <strong>{topic.topic}</strong> · {topic.practise_next}
                  {topic.strengths.length > 0 && <small>Strength: {topic.strengths.join(", ")}</small>}
                </div>
              ))}
              {insights && insights.topics.length === 0 && (
                <div className="muted">Personalized next steps will appear after you complete interview answers.</div>
              )}
            </div>
          )}
          {progress && practice && (
            <div className="learning-snapshot">
              <div className="label">Recorded activity</div>
              <div className="learning-snapshot-grid">
                <div><strong>{progress.total_answers}</strong><small>Interview answers</small></div>
                <div><strong>{progress.mock_interviews}</strong><small>Mock interviews scored</small></div>
                <div><strong>{progress.practice_days}</strong><small>Practice days</small></div>
                <div><strong>{practice.code.correct}</strong><small>Coding solved</small></div>
                <div>
                  <strong>{practice.oa.attempted ? `${Math.round(practice.oa.correct / practice.oa.attempted * 100)}%` : "—"}</strong>
                  <small>Aptitude accuracy</small>
                </div>
              </div>
              {progress.total_answers === 0 && progress.mock_interviews === 0 && (
                <div className="learning-snapshot-action">
                  <button className="btn btn-small" onClick={() => onInterview("text")}>Start interview</button>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Weekly, monthly and recommendation summaries */}
      <section
        className="dashboard-summary-row"
        aria-label="Performance summaries"
        style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 16, minWidth: 0 }}
      >
              <button type="button" className="card" onClick={() => onOpenProgress("weekly")} style={{ textAlign: "left", cursor: "pointer", color: "var(--fg)", font: "inherit" }}>
                <div className="label">Weekly score</div>
                <div className="h" style={{ fontSize: 28 }}>{weeklyReview?.score == null ? "—" : `${weeklyReview.score}/100`}</div>
                <div className="muted" style={{ fontSize: 13 }}>{weeklyReview?.priorities[0] ?? "Open your weekly review"}</div>
                <span className="btn btn-small">Weekly review</span>
              </button>
              <button type="button" className="card" onClick={() => onOpenProgress("monthly")} style={{ textAlign: "left", cursor: "pointer", color: "var(--fg)", font: "inherit" }}>
                <div className="label">Monthly progress</div>
                <div className="h" style={{ fontSize: 28 }}>{monthlyReview?.score == null ? "—" : `${monthlyReview.score}/100`}</div>
                <div className="muted" style={{ fontSize: 13 }}>{monthlyReview?.priorities[0] ?? "Open your monthly roadmap"}</div>
                <span className="btn btn-small">Monthly review</span>
              </button>
              <section className="card">
                <div className="label">One important recommendation</div>
                <div className="h" style={{ fontSize: 18 }}>{focus?.title ?? "Build a measured baseline"}</div>
                <div className="muted" style={{ fontSize: 13 }}>{focus?.detail ?? "Complete a practice activity to unlock personalized priorities."}</div>
                {focus && <button className="btn btn-small" onClick={focus.run}>{focus.action}</button>}
              </section>
            </section>

      {/* Bottom row */}
      <div className="five">
        <section className="card card-teal">
          <div className="label" style={{ color: "var(--teal)" }}>Voice interview</div>
          <div style={{ fontSize: 14, lineHeight: 1.55 }}>Speak answers aloud. The coach scores pace, filler words and clarity.</div>
          <div className="muted" style={{ fontSize: 12 }}>{progress?.total_answers ?? 0} answers scored so far</div>
          <button className="btn btn-primary btn-small" onClick={() => onInterview("voice")}>Start voice</button>
        </section>

        <section className="card">
          <div className="label">Text interview</div>
          <div style={{ fontSize: 14, lineHeight: 1.55 }}>Type answers at your pace and get a line-by-line review.</div>
          <div className="muted" style={{ fontSize: 12 }}>{progress?.mock_interviews ?? 0} mock interviews so far</div>
          <button className="btn btn-small" onClick={() => onInterview("text")}>Start typing</button>
        </section>

        <section className="card card-sky">
          <div className="label" style={{ color: "var(--sky)" }}>Face interview</div>
          <div style={{ fontSize: 14, lineHeight: 1.55 }}>Voice interview with your camera on. It flags when you look away.</div>
          <button className="btn btn-small" onClick={() => onInterview("face")}>Start face</button>
        </section>

        <section className="card card-coral">
          <div className="label" style={{ color: "var(--bad)" }}>Resume builder</div>
          <div style={{ fontSize: 14, lineHeight: 1.55 }}>Build bullets from your projects. Each one asks for a number.</div>
          <button className="btn btn-small" onClick={() => onNavigate("resume")}>Open builder</button>
        </section>

        <section className="card card-sky" style={{ gap: 8 }}>
          <div className="label" style={{ color: "var(--sky)" }}>Question bank</div>
          <div className="h" style={{ fontSize: 22 }}>Aptitude and reasoning</div>
          <div className="muted" style={{ fontSize: 13, lineHeight: 1.6 }}>
            {practice ? practice.oa.total : "—"} aptitude and reasoning questions for your OA round. Every answer comes with an explanation.
          </div>
          <div style={{ marginTop: "auto", paddingTop: 8 }}>
            <button className="btn" onClick={() => onNavigate("questions")}>Browse</button>
          </div>
        </section>
      </div>
    </div>
  );
}