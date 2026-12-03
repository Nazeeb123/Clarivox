import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { del, errorMessage, get, patch, post } from "../api";
import { Heading, todayString } from "../components/Shell";

type Task = {
  id: number;
  day: string;
  text: string;
  done: boolean;
  period_type: string;
  period_start: string | null;
  archived: boolean;
  completed_at: string | null;
  parent_task_id: number | null;
};
type TaskScope = "day" | "upcoming" | "overdue" | "all" | "history";

const SCOPES: { id: TaskScope; label: string }[] = [
  { id: "day", label: "Selected day" },
  { id: "upcoming", label: "Upcoming" },
  { id: "overdue", label: "Overdue" },
  { id: "all", label: "All active" },
  { id: "history", label: "History" },
];

type PeriodFilter = "" | "weekly" | "monthly";

// Set by the Progress page when "View study plan" or "Open study plan" is clicked.
const PLAN_FOCUS_KEY = "clarivox-plan-focus";

function readPlanFocus(): PeriodFilter {
  try {
    const saved = sessionStorage.getItem(PLAN_FOCUS_KEY);
    return saved === "weekly" || saved === "monthly" ? saved : "";
  } catch {
    return "";
  }
}

function clearPlanFocus() {
  try {
    sessionStorage.removeItem(PLAN_FOCUS_KEY);
  } catch {
    /* ignore: nothing to clear */
  }
}

// Weekly and monthly goals are stored on their first day, so show the whole period instead.
function formatPeriodLabel(task: Task): string {
  const start = new Date(`${task.day}T12:00:00`);
  if (Number.isNaN(start.getTime())) return task.day;
  if (task.period_type === "weekly") {
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    const fmt = (d: Date) => d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
    return `Week of ${fmt(start)} – ${fmt(end)}`;
  }
  if (task.period_type === "monthly") {
    return start.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  }
  return task.day;
}

export default function Plan() {
  const [day, setDay] = useState(todayString());
  const [periodFilter, setPeriodFilter] = useState<PeriodFilter>(readPlanFocus);
  const [scope, setScope] = useState<TaskScope>(() => (readPlanFocus() ? "all" : "day"));
  const [tasks, setTasks] = useState<Task[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [savingTask, setSavingTask] = useState<number | null>(null);
  const [editingTask, setEditingTask] = useState<number | null>(null);
  const [editText, setEditText] = useState("");
  const [editDay, setEditDay] = useState("");

  async function loadTasks() {
    setLoading(true);
    setError("");
    try {
      setTasks(await get<Task[]>("/api/plan?include_archived=true"));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadTasks();
    clearPlanFocus();
  }, []);

  const visibleTasks = useMemo(() => {
    return tasks.filter((task) => {
      if (periodFilter && task.period_type !== periodFilter) return false;
      if (scope === "history") return task.archived || task.done;
      if (task.archived) return false;
      if (scope === "day") return task.day === day;
      if (scope === "upcoming") return !task.done && task.day > todayString();
      if (scope === "overdue") return !task.done && task.day < todayString();
      return true;
    }).sort((a, b) => a.day.localeCompare(b.day) || a.id - b.id);
  }, [tasks, scope, day, periodFilter]);
  const parentIds = new Set(tasks.map((task) => task.parent_task_id).filter((id): id is number => id !== null));
  const active = visibleTasks.filter((task) => !task.archived && !parentIds.has(task.id));
  const completed = active.filter((task) => task.done).length;
  const completion = active.length ? Math.round((completed / active.length) * 100) : null;

  async function add(e: FormEvent) {
    e.preventDefault();
    setError("");
    try {
      const task = await post<Task>("/api/plan/tasks", { day, text });
      setTasks((list) => [...list, task]);
      setText("");
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function toggle(task: Task) {
    try {
      const updated = await patch<Task>(`/api/plan/tasks/${task.id}`, { done: !task.done });
      setTasks((list) => list.map((item) => item.id === task.id ? updated : item));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function saveEdit(task: Task) {
    setSavingTask(task.id);
    setError("");
    try {
      const updated = await patch<Task>(`/api/plan/tasks/${task.id}`, { text: editText, day: editDay });
      setTasks((list) => list.map((item) => item.id === task.id ? updated : item));
      setEditingTask(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSavingTask(null);
    }
  }

  async function archive(task: Task) {
    try {
      await del(`/api/plan/tasks/${task.id}`);
      setTasks((list) => list.map((item) => item.id === task.id ? { ...item, archived: true } : item));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function restore(task: Task) {
    try {
      const updated = await patch<Task>(`/api/plan/tasks/${task.id}`, { archived: false });
      setTasks((list) => list.map((item) => item.id === task.id ? updated : item));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function deleteForever(task: Task) {
    if (!window.confirm(`Permanently delete "${task.text}"? This cannot be undone.`)) return;
    setError("");
    try {
      await del(`/api/plan/tasks/${task.id}?permanent=true`);
      setTasks((list) => list.filter((item) => item.id !== task.id));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <Heading label="Study plan" title="Goals, tasks, and progress">
        {scope === "day" && <input className="input input-pill" type="date" style={{ maxWidth: 200 }} value={day} onChange={(e) => setDay(e.target.value)} />}
      </Heading>
      {error && <div className="error">{error}</div>}
      {periodFilter && (
        <div className="notice row row-between wrap">
          <span>Showing your {periodFilter} plan.</span>
          <button className="btn btn-small" onClick={() => setPeriodFilter("")}>Show all tasks</button>
        </div>
      )}

      <div className="row wrap" role="tablist" aria-label="Task filters">
        {SCOPES.map((item) => <button key={item.id} type="button" role="tab" aria-selected={scope === item.id} className={`btn btn-small ${scope === item.id ? "btn-primary" : ""}`} onClick={() => setScope(item.id)}>{item.label}</button>)}
      </div>

      {scope !== "history" && (
        <form className="card row wrap" onSubmit={add}>
          <input className="input input-pill" type="date" value={day} onChange={(e) => setDay(e.target.value)} aria-label="Task date" />
          <input
            className="input input-pill"
            placeholder="For example: Review linked lists"
            value={text}
            onChange={(e) => setText(e.target.value)}
            required
            maxLength={300}
            style={{ flex: 1, minWidth: 240 }}
          />
          <button className="btn btn-primary" type="submit">Add task</button>
        </form>
      )}

      <section className="card">
        <div className="row row-between">
          <span className="label">{scope === "day" ? day : SCOPES.find((item) => item.id === scope)?.label}</span>
          <span className="muted" style={{ fontSize: 12 }}>
            {scope === "history" ? `${visibleTasks.length} historical tasks` : completion === null ? "No tasks scheduled" : `${completed}/${active.length} complete · ${completion}%`}
          </span>
        </div>
        {loading && <div className="muted">Loading your plan…</div>}
        {!loading && visibleTasks.length === 0 && <div className="muted">No tasks in this view.</div>}
        {visibleTasks.map((task) => (
          <div key={task.id} style={{ borderTop: "1px solid var(--line)", padding: "12px 0 4px", paddingLeft: task.parent_task_id ? 18 : 0 }}>
            {editingTask === task.id ? (
              <div className="row wrap">
                <input className="input input-pill" type="date" value={editDay} onChange={(e) => setEditDay(e.target.value)} />
                <input className="input input-pill" value={editText} maxLength={300} onChange={(e) => setEditText(e.target.value)} style={{ flex: 1, minWidth: 180 }} />
                <button className="btn btn-small btn-primary" onClick={() => saveEdit(task)} disabled={savingTask === task.id}>{savingTask === task.id ? "Saving…" : "Save"}</button>
                <button className="btn btn-small" onClick={() => setEditingTask(null)}>Cancel</button>
              </div>
            ) : (
              <div className="row row-between wrap">
                <div className="row" style={{ alignItems: "flex-start" }}>
                  {!task.archived && <button className={`check ${task.done ? "done" : ""}`} onClick={() => toggle(task)} aria-label={`${task.done ? "Reopen" : "Complete"} ${task.text}`} />}
                  <div>
                    <div style={{ textDecoration: task.done ? "line-through" : "none", color: task.done ? "var(--faint)" : undefined }}>{task.text}</div>
                    <small className="muted">{formatPeriodLabel(task)} · {task.period_type === "daily" ? "Daily task" : `${task.period_type[0].toUpperCase()}${task.period_type.slice(1)} goal`}{task.completed_at ? ` · completed ${new Date(task.completed_at).toLocaleDateString()}` : ""}{task.archived ? " · archived" : ""}</small>
                  </div>
                </div>
                <div className="row">
                  {task.archived ? (
                    <>
                      <button className="btn btn-small" onClick={() => restore(task)}>Restore</button>
                      <button className="btn btn-small btn-danger" onClick={() => deleteForever(task)}>Delete permanently</button>
                    </>
                  ) : (
                    <>
                      <button className="btn btn-small" onClick={() => { setEditingTask(task.id); setEditText(task.text); setEditDay(task.day); }}>Edit / reschedule</button>
                      <button className="btn btn-small" onClick={() => archive(task)} aria-label={`Archive ${task.text}`}>Archive</button>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        ))}
      </section>
    </div>
  );
}