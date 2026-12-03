import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { del, errorMessage, get, patch, post } from "../api";
import { Heading } from "../components/Shell";
import "./jobs.css";
import AIWait from "../components/AIWait";

// "interview" is shown as "Selected": being shortlisted for interviews.
const STAGES = [
  { key: "saved", label: "Saved" },
  { key: "applied", label: "Applied" },
  { key: "interview", label: "Selected" },
  { key: "offer", label: "Offer" },
  { key: "rejected", label: "Rejected" },
] as const;

type Status = (typeof STAGES)[number]["key"];
type SortKey = "recent" | "applied" | "interview";

type Job = {
  id: number;
  company: string;
  role: string;
  status: Status;
  match_score: number | null;
  created_at: string;
  applied_at: string | null;
  interview_at: string | null;
};

type Analysis = {
  match: number;
  strengths: string[];
  gaps: string[];
  steps_to_100: string[];
  requirements?: { requirement: string; met: boolean }[];
  interview_questions: string[];
};

type Detail = { url: string; description: string; analysis: Analysis | null };
type ChatMsg = { role: "user" | "assistant"; content: string };

const SUGGESTED = [
  "What should I learn first?",
  "How do I explain my gaps in an interview?",
  "Give me a 2-week plan",
  "Which project should I build first?",
];

const bubble = (role: ChatMsg["role"]) => ({
  alignSelf: role === "user" ? ("flex-end" as const) : ("flex-start" as const),
  maxWidth: "88%",
  padding: "10px 13px",
  borderRadius: 14,
  lineHeight: 1.55,
  fontSize: 14,
  whiteSpace: "pre-wrap" as const,
  wordBreak: "break-word" as const,
  background: role === "user" ? "var(--msg-user-bg)" : "var(--msg-ai-bg)",
  color: role === "user" ? "var(--msg-user-fg)" : "var(--msg-ai-fg)",
  border: `1px solid ${role === "user" ? "var(--msg-user-border)" : "var(--msg-ai-border)"}`,
});

function dateTimeLocal(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function shortDate(value: string | null): string {
  if (!value) return "Not recorded";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Not recorded";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date);
}

// Returns a percentage, or null when there is nothing to divide by, so no misleading number is shown.
function percent(part: number, whole: number): string | null {
  return whole > 0 ? `${Math.round((part / whole) * 100)}%` : null;
}

type Coach = {
  how_to_get_job: string[];
  skills_to_learn: string[];
  projects_to_build: string[];
  resume_draft: string;
  cover_note: string;
};

function Items({ items, ordered = false }: { items: string[]; ordered?: boolean }) {
  if (items.length === 0) return <div className="muted" style={{ fontSize: 13 }}>None listed.</div>;
  const Tag = ordered ? "ol" : "ul";
  return (
    <Tag style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 6, fontSize: 14, lineHeight: 1.55 }}>
      {items.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </Tag>
  );
}

function AnalysisView({ a }: { a: Analysis }) {
  const requirements = a.requirements ?? [];
  const demonstrated = requirements.filter((r) => r.met).length;
  return (
    <div className="bento" style={{ gridTemplateColumns: "repeat(3, 1fr)" }}>
      <div className="card card-sky">
        <div className="label">Match estimate</div>
        <div className="big-num">{a.match}%</div>
        {requirements.length > 0 && (
          <div className="muted" style={{ fontSize: 13 }}>
            {demonstrated} of {requirements.length} requirements demonstrated in your resume
          </div>
        )}
        <div className="bar"><span style={{ width: `${a.match}%` }} /></div>
        <div className="muted" style={{ fontSize: 12 }}>
          This is an estimate from your saved resume and this job description. It is not an employer's decision.
        </div>
      </div>
      <div className="card">
        <div className="label">What already matches</div>
        <Items items={a.strengths} />
      </div>
      <div className="card card-coral">
        <div className="label" style={{ color: "var(--bad)" }}>What is missing</div>
        <Items items={a.gaps} />
      </div>
      {requirements.length > 0 && (
        <div className="card span-2" style={{ gap: 8 }}>
          <div className="label">Requirement by requirement</div>
          <div className="muted" style={{ fontSize: 12 }}>
            "Not demonstrated" means your resume doesn't show it. It doesn't mean you lack the skill.
          </div>
          {requirements.map((r, i) => (
            <div
              key={i}
              className="row row-between wrap"
              style={{ borderTop: "1px solid var(--line)", padding: "8px 0", gap: 8 }}
            >
              <span style={{ fontSize: 14 }}>{r.requirement}</span>
              <span className={r.met ? "activity-good" : "activity-warn"} style={{ fontSize: 13 }}>
                {r.met ? "Demonstrated" : "Not demonstrated"}
              </span>
            </div>
          ))}
        </div>
      )}
      <div className="card span-2">
        <div className="label">Steps to a higher match</div>
        <Items items={a.steps_to_100} ordered />
      </div>
      <div className="card">
        <div className="label">Likely interview questions</div>
        <Items items={a.interview_questions} ordered />
      </div>
    </div>
  );
}

const preStyle = {
  whiteSpace: "pre-wrap" as const,
  margin: 0,
  fontSize: 13,
  lineHeight: 1.55,
  fontFamily: "inherit",
  maxHeight: 520,
  overflow: "auto",
  minWidth: 0,
};

function CoachView({ c, onCopy }: { c: Coach; onCopy: () => void }) {
  return (
    <div className="bento" style={{ gridTemplateColumns: "repeat(2, 1fr)" }}>
      <div className="card span-2">
        <div className="label">How to get this job</div>
        <Items items={c.how_to_get_job} ordered />
      </div>
      <div className="card">
        <div className="label">Skills to learn</div>
        <Items items={c.skills_to_learn} />
      </div>
      <div className="card">
        <div className="label">Projects to build</div>
        <Items items={c.projects_to_build} />
      </div>
      <div className="card span-2" style={{ gap: 10 }}>
        <div className="row row-between wrap">
          <div className="label">Resume for this job</div>
          <button className="btn btn-small" onClick={onCopy} disabled={!c.resume_draft}>Copy</button>
        </div>
        <div className="muted" style={{ fontSize: 12 }}>
          Text in [square brackets] is a gap. Replace it with a real example, and delete any line you can't back up.
        </div>
        <pre style={preStyle}>{c.resume_draft || "No draft came back. Try again."}</pre>
      </div>
      <div className="card span-2" style={{ gap: 10 }}>
        <div className="label">Message to the recruiter</div>
        <pre style={preStyle}>{c.cover_note || "No message came back. Try again."}</pre>
      </div>
    </div>
  );
}

export default function Jobs() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loadingJobs, setLoadingJobs] = useState(true);
  const [interviewDates, setInterviewDates] = useState<Record<number, string>>({});
  const [form, setForm] = useState({ company: "", role: "", url: "" });
  const [showDesc, setShowDesc] = useState(false);
  const [newDesc, setNewDesc] = useState("");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<Status | "all">("all");
  const [sortKey, setSortKey] = useState<SortKey>("recent");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [pasteText, setPasteText] = useState("");
  const [editing, setEditing] = useState<{ company: string; role: string; url: string } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Job | null>(null);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [coach, setCoach] = useState<Coach | null>(null);
  const [chat, setChat] = useState<ChatMsg[]>([]);
  const [chatInput, setChatInput] = useState("");

  async function loadJobs() {
    setJobs(await get<Job[]>("/api/jobs"));
  }

  useEffect(() => {
    loadJobs()
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setLoadingJobs(false));
  }, []);

  async function openJob(id: number) {
    setSelectedId(id);
    setCoach(null);
    setChat([]);
    setChatInput("");
    setEditing(null);
    setError("");
    try {
      setDetail(await get<Detail>(`/api/jobs/${id}/detail`));
      setPasteText("");
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function askCoach(text: string) {
    const question = text.trim();
    if (!question || selectedId === null || busy !== "") return;
    const history = chat.slice(-10);
    setChat([...chat, { role: "user", content: question }]);
    setChatInput("");
    setBusy("chat");
    setError("");
    try {
      const res = await post<{ reply: string }>(`/api/jobs/${selectedId}/chat`, { message: question, history });
      setChat((c) => [...c, { role: "assistant", content: res.reply }]);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }

  async function addJob(e: FormEvent) {
    e.preventDefault();
    if (busy !== "") return;
    setBusy("add");
    setError("");
    setNotice("");
    try {
      const created = await post<{ id: number; url: string; has_description: boolean; match_score: number | null }>(
        "/api/jobs/import",
        {
          company: form.company.trim(),
          role: form.role.trim(),
          url: form.url.trim(),
          description: newDesc,
        },
      );
      setForm({ company: "", role: "", url: "" });
      setNewDesc("");
      setShowDesc(false);
      await loadJobs();
      setNotice(
        created.match_score !== null
          ? `Job added. Your resume matches this job ${created.match_score}%. Open Details to see the requirements.`
          : created.url && !created.has_description
            ? "Saved. The app couldn't read that link, so paste the job description in Details to get the AI match."
            : "Job added. Upload your resume in Resume lab, then open Details to run the AI match.",
      );
      await openJob(created.id);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }

  async function saveDescription() {
    if (selectedId === null || !pasteText.trim() || busy !== "") return;
    setBusy("desc");
    setError("");
    try {
      await patch(`/api/jobs/${selectedId}/description`, { description: pasteText });
      await openJob(selectedId);
      setNotice("Description saved. Now press Analyze with AI.");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }

  async function analyze() {
    if (selectedId === null || busy !== "") return;
    setBusy("analyze");
    setError("");
    setNotice("");
    try {
      const analysis = await post<Analysis>(`/api/jobs/${selectedId}/analyze`, {});
      setDetail((d) => (d ? { ...d, analysis } : d));
      await loadJobs();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }

  async function getCoach() {
    if (selectedId === null || busy !== "") return;
    setBusy("coach");
    setError("");
    try {
      setCoach(await post<Coach>(`/api/jobs/${selectedId}/coach`, {}));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }

  function copyDraft() {
    if (coach) navigator.clipboard?.writeText(coach.resume_draft).catch(() => {});
  }

  async function move(job: Job, status: Status) {
    try {
      await patch(`/api/jobs/${job.id}`, { status });
      await loadJobs();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function saveInterviewDate(job: Job) {
    if (busy !== "") return;
    const value = interviewDates[job.id] ?? dateTimeLocal(job.interview_at);
    setBusy(`date-${job.id}`);
    try {
      const updated = await patch<Job>(`/api/jobs/${job.id}`, {
        status: job.status,
        interview_at: value ? new Date(value).toISOString() : null,
      });
      setJobs((current) => current.map((item) => (item.id === job.id ? updated : item)));
      setInterviewDates((current) => ({ ...current, [job.id]: dateTimeLocal(updated.interview_at) }));
      setNotice("Interview date saved.");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }

  async function saveEdit() {
    if (selectedId === null || !editing || busy !== "") return;
    setBusy("edit");
    setError("");
    try {
      const updated = await patch<Job>(`/api/jobs/${selectedId}`, {
        company: editing.company.trim(),
        role: editing.role.trim(),
        url: editing.url.trim(),
      });
      setJobs((current) => current.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)));
      setEditing(null);
      setNotice("Job details saved.");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }

  async function confirmDelete() {
    if (!pendingDelete || busy !== "") return;
    const job = pendingDelete;
    setBusy(`delete-${job.id}`);
    setError("");
    try {
      await del(`/api/jobs/${job.id}`);
      if (selectedId === job.id) {
        setSelectedId(null);
        setDetail(null);
      }
      setPendingDelete(null);
      await loadJobs();
      setNotice(`Removed ${job.company} · ${job.role}.`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }

  // Filtering and sorting only change what the board shows. The stats always cover every job.
  const visibleJobs = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = jobs.filter((j) => {
      if (statusFilter !== "all" && j.status !== statusFilter) return false;
      if (!q) return true;
      return j.company.toLowerCase().includes(q) || j.role.toLowerCase().includes(q);
    });
    const time = (value: string | null) => (value ? new Date(value).getTime() : null);
    return [...list].sort((a, b) => {
      if (sortKey === "recent") return time(b.created_at)! - time(a.created_at)!;
      const key = sortKey === "applied" ? (j: Job) => time(j.applied_at) : (j: Job) => time(j.interview_at);
      const av = key(a);
      const bv = key(b);
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      return sortKey === "applied" ? bv - av : av - bv;
    });
  }, [jobs, query, statusFilter, sortKey]);

  const count = (s: Status) => jobs.filter((j) => j.status === s).length;
  const applications = jobs.filter((j) => j.status !== "saved").length;
  const reachedInterview = count("interview") + count("offer");
  const offers = count("offer");
  const rejected = count("rejected");
  const now = Date.now();
  const upcomingInterviews = jobs
    .filter((j) => j.interview_at && new Date(j.interview_at).getTime() >= now)
    .sort((a, b) => new Date(a.interview_at ?? "").getTime() - new Date(b.interview_at ?? "").getTime());
  const recentActivity = [...jobs]
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .slice(0, 5);
  const selectedJob = jobs.find((j) => j.id === selectedId) ?? null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <Heading label="Job pipeline" title="Track every application" />

      {error && <div className="error">{error}</div>}
      {notice && <div className="notice">{notice}</div>}

      {/* Analytics */}
      <section className="card" style={{ gap: 14 }}>
        <div className="row row-between wrap">
          <div className="label">Application analytics</div>
          <span className="muted" style={{ fontSize: 12 }}>Based on each job's current stage</span>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12 }}>
          <div className="card" style={{ padding: 14 }}>
            <div className="label">Tracked jobs</div>
            <div className="big-num" style={{ fontSize: 30 }}>{jobs.length}</div>
          </div>
          <div className="card" style={{ padding: 14 }}>
            <div className="label">Applications</div>
            <div className="big-num" style={{ fontSize: 30 }}>{applications}</div>
            <div className="muted" style={{ fontSize: 12 }}>Every job past Saved</div>
          </div>
          <div className="card" style={{ padding: 14 }}>
            <div className="label">Interviews</div>
            <div className="big-num" style={{ fontSize: 30 }}>{reachedInterview}</div>
            <div className="muted" style={{ fontSize: 12 }}>Selected or offer</div>
          </div>
          <div className="card" style={{ padding: 14 }}>
            <div className="label">Offers</div>
            <div className="big-num" style={{ fontSize: 30 }}>{offers}</div>
          </div>
          <div className="card" style={{ padding: 14 }}>
            <div className="label">Rejections</div>
            <div className="big-num" style={{ fontSize: 30 }}>{rejected}</div>
            <div className="muted" style={{ fontSize: 12 }}>{percent(rejected, applications) ?? "—"} of applications</div>
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 12 }}>
          <div className="card" style={{ padding: 14, gap: 6 }}>
            <div className="label">Application to interview</div>
            <div className="h" style={{ fontSize: 20 }}>{percent(reachedInterview, applications) ?? "Not enough data"}</div>
            <div className="muted" style={{ fontSize: 12 }}>
              {reachedInterview} selected or offer ÷ {applications} applications
            </div>
          </div>
          <div className="card" style={{ padding: 14, gap: 6 }}>
            <div className="label">Interview to offer</div>
            <div className="h" style={{ fontSize: 20 }}>{percent(offers, reachedInterview) ?? "Not enough data"}</div>
            <div className="muted" style={{ fontSize: 12 }}>
              {offers} offers ÷ {reachedInterview} selected or offer
            </div>
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 12 }}>
          <div className="card" style={{ padding: 14, gap: 6 }}>
            <div className="label">Upcoming interviews</div>
            {upcomingInterviews.length === 0 ? (
              <div className="muted" style={{ fontSize: 13 }}>
                None scheduled. Set a date on a Selected job to see it here.
              </div>
            ) : (
              upcomingInterviews.slice(0, 3).map((j) => (
                <div key={j.id} className="row row-between" style={{ fontSize: 14 }}>
                  <span>{j.company} · {j.role}</span>
                  <span className="muted" style={{ fontSize: 12 }}>{shortDate(j.interview_at)}</span>
                </div>
              ))
            )}
          </div>
          <div className="card" style={{ padding: 14, gap: 6 }}>
            <div className="label">Recent activity</div>
            {recentActivity.length === 0 ? (
              <div className="muted" style={{ fontSize: 13 }}>Jobs you add will appear here.</div>
            ) : (
              recentActivity.map((j) => (
                <div key={j.id} className="row row-between" style={{ fontSize: 13 }}>
                  <span>{j.company} · {j.role}</span>
                  <span className="muted" style={{ fontSize: 12 }}>
                    {STAGES.find((s) => s.key === j.status)?.label} · {shortDate(j.created_at)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </section>

      {/* Add job */}
      <form className="card" onSubmit={addJob} style={{ gap: 12 }}>
        <div className="row wrap">
          <input
            className="input input-pill"
            style={{ maxWidth: 220 }}
            placeholder="Company"
            aria-label="Company"
            value={form.company}
            onChange={(e) => setForm({ ...form, company: e.target.value })}
            required
          />
          <input
            className="input input-pill"
            style={{ maxWidth: 240 }}
            placeholder="Role"
            aria-label="Role"
            value={form.role}
            onChange={(e) => setForm({ ...form, role: e.target.value })}
            required
          />
          <input
            className="input input-pill"
            style={{ flex: 1, minWidth: 240 }}
            placeholder="Job link (paste from the job website)"
            aria-label="Job link"
            value={form.url}
            onChange={(e) => setForm({ ...form, url: e.target.value })}
          />
          <button className="btn btn-primary" type="submit" disabled={busy !== ""}>
            {busy === "add" ? "Adding..." : "Add job"}
          </button>
        </div>
        <div className="row">
          <button type="button" className="link-btn" onClick={() => setShowDesc((s) => !s)}>
            {showDesc ? "Hide job description" : "Paste job description instead (optional)"}
          </button>
        </div>
        {showDesc && (
          <textarea
            className="textarea"
            style={{ minHeight: 140 }}
            placeholder="Paste the job description here. Use this when the link can't be read."
            aria-label="Job description"
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
          />
        )}
      </form>

      {!loadingJobs && jobs.length === 0 && (
        <div className="notice">
          Start with one job you really want. Paste its link above, or add the company and role and paste the
          description. Then upload your resume in Resume lab, so the match can run.
        </div>
      )}

      {/* Filters */}
      {jobs.length > 0 && (
        <div className="row wrap" style={{ gap: 10 }}>
          <input
            className="input input-pill"
            style={{ maxWidth: 280, flex: 1 }}
            placeholder="Search by company or role"
            aria-label="Search applications"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <select
            className="select"
            style={{ maxWidth: 180 }}
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as Status | "all")}
          >
            <option value="all">All statuses</option>
            {STAGES.map((s) => (
              <option key={s.key} value={s.key}>{s.label}</option>
            ))}
          </select>
          <select
            className="select"
            style={{ maxWidth: 200 }}
            aria-label="Sort applications"
            value={sortKey}
            onChange={(e) => setSortKey(e.target.value as SortKey)}
          >
            <option value="recent">Recently added</option>
            <option value="applied">Application date</option>
            <option value="interview">Interview date</option>
          </select>
          <span className="muted" style={{ fontSize: 12 }}>{visibleJobs.length} shown</span>
        </div>
      )}

      {/* Delete confirmation */}
      {pendingDelete && (
        <div className="card card-coral row row-between wrap" role="alertdialog" aria-label="Confirm delete">
          <span>
            Remove <strong>{pendingDelete.company} · {pendingDelete.role}</strong> from your tracker? This also removes
            its saved coach chat.
          </span>
          <div className="row" style={{ gap: 8 }}>
            <button className="btn btn-small" onClick={() => setPendingDelete(null)} disabled={busy !== ""}>Cancel</button>
            <button className="btn btn-small btn-danger" onClick={confirmDelete} disabled={busy !== ""}>
              {busy.startsWith("delete-") ? "Removing..." : "Remove"}
            </button>
          </div>
        </div>
      )}

      {/* Pipeline board */}
      <div className="kanban">
        {STAGES.map((stage) => {
          const items = visibleJobs.filter((j) => j.status === stage.key);
          return (
            <div key={stage.key} className="kanban-col">
              <div className="label" style={{ color: stage.key === "offer" ? "var(--sky)" : stage.key === "rejected" ? "var(--bad)" : undefined }}>
                {stage.label} ({items.length})
              </div>
              {items.map((job) => (
                <div key={job.id} className="job" style={{ borderColor: selectedId === job.id ? "var(--sky)" : undefined }}>
                  <div className="h" style={{ fontSize: 14 }}>{job.company}</div>
                  <div className="muted">{job.role}</div>
                  {job.match_score !== null && (
                    <div style={{ color: "var(--sky)", fontSize: 12 }}>{job.match_score}% estimated match</div>
                  )}
                  {job.applied_at && (
                    <div className="muted" style={{ fontSize: 11 }}>Applied {shortDate(job.applied_at)}</div>
                  )}
                  <select
                    className="select"
                    style={{ padding: "6px 10px", fontSize: 12 }}
                    value={job.status}
                    onChange={(e) => move(job, e.target.value as Status)}
                    aria-label={`Status for ${job.company}`}
                  >
                    {STAGES.map((s) => (
                      <option key={s.key} value={s.key}>{s.label}</option>
                    ))}
                  </select>
                  {job.status === "interview" && (
                    <div style={{ display: "grid", gap: 6 }}>
                      <label className="muted" htmlFor={`interview-date-${job.id}`} style={{ fontSize: 11 }}>
                        Interview date and time
                      </label>
                      <input
                        id={`interview-date-${job.id}`}
                        className="input"
                        type="datetime-local"
                        value={interviewDates[job.id] ?? dateTimeLocal(job.interview_at)}
                        onChange={(event) => setInterviewDates((current) => ({ ...current, [job.id]: event.target.value }))}
                      />
                      <button
                        className="btn btn-small"
                        onClick={() => saveInterviewDate(job)}
                        disabled={busy !== ""}
                      >
                        {busy === `date-${job.id}` ? "Saving..." : "Save date"}
                      </button>
                    </div>
                  )}
                  <div className="row" style={{ gap: 6 }}>
                    <button className="btn btn-small" onClick={() => openJob(job.id)}>Details</button>
                    <button
                      className="btn btn-small btn-danger"
                      onClick={() => setPendingDelete(job)}
                      disabled={busy !== ""}
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
              {items.length === 0 && (
                <div className="muted" style={{ fontSize: 12 }}>
                  {jobs.length === 0 ? "Nothing here yet." : "No jobs match the filter."}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Details and AI match */}
      {selectedId !== null && detail && (
        <section className="card" style={{ gap: 16 }}>
          <div className="row row-between wrap">
            <div>
              <div className="label">Job details</div>
              <div className="h" style={{ fontSize: 20 }}>
                {selectedJob ? `${selectedJob.company} · ${selectedJob.role}` : "Job"}
              </div>
            </div>
            <div className="row" style={{ gap: 8 }}>
              {detail.url && (
                <a className="btn btn-small" href={detail.url} target="_blank" rel="noreferrer">Open link</a>
              )}
              <button
                className="btn btn-small"
                onClick={() =>
                  selectedJob &&
                  setEditing({ company: selectedJob.company, role: selectedJob.role, url: detail.url ?? "" })
                }
                disabled={editing !== null}
              >
                Edit details
              </button>
              <button className="btn btn-small" onClick={() => { setSelectedId(null); setDetail(null); setEditing(null); }}>
                Close
              </button>
            </div>
          </div>

          {editing && (
            <div className="card" style={{ gap: 10, padding: 14 }}>
              <div className="row wrap" style={{ gap: 8 }}>
                <input
                  className="input input-pill"
                  style={{ maxWidth: 220 }}
                  aria-label="Edit company"
                  value={editing.company}
                  onChange={(e) => setEditing({ ...editing, company: e.target.value })}
                />
                <input
                  className="input input-pill"
                  style={{ maxWidth: 240 }}
                  aria-label="Edit role"
                  value={editing.role}
                  onChange={(e) => setEditing({ ...editing, role: e.target.value })}
                />
                <input
                  className="input input-pill"
                  style={{ flex: 1, minWidth: 220 }}
                  aria-label="Edit link"
                  value={editing.url}
                  onChange={(e) => setEditing({ ...editing, url: e.target.value })}
                />
              </div>
              <div className="row" style={{ gap: 8, justifyContent: "flex-end" }}>
                <button className="btn btn-small" onClick={() => setEditing(null)} disabled={busy !== ""}>Cancel</button>
                <button
                  className="btn btn-small btn-primary"
                  onClick={saveEdit}
                  disabled={busy !== "" || !editing.company.trim() || !editing.role.trim()}
                >
                  {busy === "edit" ? "Saving..." : "Save details"}
                </button>
              </div>
            </div>
          )}

          {!detail.description ? (
            <>
              <div className="muted" style={{ fontSize: 14 }}>
                No job description yet. Paste it below so the AI can compare it with your resume.
              </div>
              <textarea
                className="textarea"
                style={{ minHeight: 160 }}
                placeholder="Paste the job description here"
                aria-label="Job description"
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
              />
              <div className="row" style={{ justifyContent: "flex-end" }}>
                <button
                  className="btn btn-primary btn-small"
                  onClick={saveDescription}
                  disabled={busy !== "" || !pasteText.trim()}
                >
                  {busy === "desc" ? "Saving..." : "Save description"}
                </button>
              </div>
            </>
          ) : (
            <div className="row row-between wrap">
              <span className="muted" style={{ fontSize: 13 }}>
                Job description saved ({detail.description.length} characters).
              </span>
              <button className="btn btn-primary btn-small" onClick={analyze} disabled={busy !== ""}>
                {busy === "analyze"
                  ? "Analyzing (may take a minute)..."
                  : detail.analysis
                    ? "Run match again"
                    : "Run AI match"}
              </button>
            </div>
          )}

          {busy === "analyze" && <AIWait label="Matching your resume" />}
          {detail.analysis && <AnalysisView a={detail.analysis} />}

          {detail.analysis && (
            <div className="row row-between wrap">
              <div>
                <div className="label">Ready to get this job?</div>
                <div className="muted" style={{ fontSize: 13 }}>
                  The AI builds a plan and a resume draft for this job from your profile and resume.
                </div>
              </div>
              <button className="btn btn-primary btn-small" onClick={getCoach} disabled={busy !== ""}>
                {busy === "coach"
                  ? "Building your plan (may take a minute)..."
                  : coach
                    ? "Rebuild plan"
                    : "Help me get this job"}
              </button>
            </div>
          )}

          {busy === "coach" && <AIWait label="Building your plan" />}
          {coach && <CoachView c={coach} onCopy={copyDraft} />}
          {coach && (
            <section className="card" style={{ gap: 12 }}>
              <div className="label">Ask your coach about this job</div>
              <div className="muted" style={{ fontSize: 13 }}>
                Ask how to learn a skill, how to explain a gap in the interview, or for a day-by-day plan.
              </div>
              <div className="row wrap" style={{ gap: 8 }}>
                {SUGGESTED.map((s) => (
                  <button key={s} className="btn btn-small" onClick={() => askCoach(s)} disabled={busy !== ""}>
                    {s}
                  </button>
                ))}
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 10, maxHeight: 420, overflowY: "auto" }}>
                {chat.length === 0 && <div className="muted" style={{ fontSize: 13 }}>No questions yet.</div>}
                {chat.map((m, i) => (
                  <div key={i} style={bubble(m.role)}>{m.content}</div>
                ))}
                {busy === "chat" && <AIWait label="Your coach is thinking" />}
              </div>
              <form
                className="row"
                onSubmit={(e) => {
                  e.preventDefault();
                  askCoach(chatInput);
                }}
              >
                <input
                  className="input input-pill"
                  style={{ flex: 1, minWidth: 0 }}
                  placeholder="Ask anything about this job..."
                  aria-label="Ask your coach"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                />
                <button className="btn btn-primary btn-small" type="submit" disabled={busy !== "" || !chatInput.trim()}>
                  Send
                </button>
              </form>
            </section>
          )}
        </section>
      )}
    </div>
  );
}