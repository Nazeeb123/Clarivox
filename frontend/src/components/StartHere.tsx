import { useEffect, useState } from "react";
import { get } from "../api";
import type { PageId } from "./Layout";

type Step = { key: string; title: string; why: string; page: PageId; done: boolean };

export default function StartHere({ onNavigate }: { onNavigate: (p: PageId) => void }) {
  const [steps, setSteps] = useState<Step[] | null>(null);

  useEffect(() => {
    Promise.all([
      get<Record<string, string>>("/api/profile").catch(() => ({} as Record<string, string>)),
      get<{ chunks: number }>("/api/resume").catch(() => ({ chunks: 0 })),
      get<{ total_answers: number }>("/api/progress").catch(() => ({ total_answers: 0 })),
      get<{ match_score: number | null }[]>("/api/jobs").catch(() => []),
    ]).then(([profile, resume, progress, jobs]) => {
      const profileFilled = Object.values(profile).some((v) => typeof v === "string" && v.trim() !== "");
      setSteps([
        {
          key: "profile",
          title: "Tell us about you",
          why: "Your skills and projects make job matches accurate.",
          page: "profile",
          done: profileFilled,
        },
        {
          key: "resume",
          title: "Upload your resume",
          why: "The AI reads it to find your strengths and gaps.",
          page: "resume",
          done: resume.chunks > 0,
        },
        {
          key: "practice",
          title: "Answer your first question",
          why: "One answer gives you a score and a tip.",
          page: "questions",
          done: progress.total_answers > 0,
        },
        {
          key: "job",
          title: "Add a job you want",
          why: "Paste a link and see how well you match.",
          page: "jobs",
          done: jobs.length > 0,
        },
        {
          key: "match",
          title: "Check your match",
          why: "See what's missing and how to close the gap.",
          page: "jobs",
          done: jobs.some((j) => j.match_score !== null),
        },
      ]);
    });
  }, []);

  if (steps === null) return null;

  const doneCount = steps.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done);
  const percent = Math.round((doneCount / steps.length) * 100);

  return (
    <section className="card" style={{ gap: 14 }}>
      <div className="row row-between wrap">
        <div>
          <div className="label">Start here</div>
          <div className="h" style={{ fontSize: 22 }}>
            {next
              ? `${doneCount} of ${steps.length} done. Next: ${next.title.toLowerCase()}.`
              : "You're set up. Keep practising to get sharper."}
          </div>
        </div>
        {next && (
          <button className="btn btn-primary btn-small" onClick={() => onNavigate(next.page)}>
            {next.title}
          </button>
        )}
      </div>

      <div className="bar"><span style={{ width: `${percent}%` }} /></div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 10 }}>
        {steps.map((s) => (
          <button
            key={s.key}
            onClick={() => onNavigate(s.page)}
            className="card"
            style={{ textAlign: "left", padding: 14, cursor: "pointer", opacity: s.done ? 0.75 : 1 }}
          >
            <div style={{ fontSize: 13, color: s.done ? "var(--sky)" : "var(--muted)" }}>
              {s.done ? "✓ Done" : "To do"}
            </div>
            <div style={{ fontWeight: 600, marginTop: 4 }}>{s.title}</div>
            {!s.done && <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{s.why}</div>}
          </button>
        ))}
      </div>
    </section>
  );
}