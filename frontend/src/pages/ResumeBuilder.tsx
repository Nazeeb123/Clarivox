import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { errorMessage, get, patch, post } from "../api";

type Style = "classic" | "clean" | "compact";
type SectionId =
  | "summary"
  | "experience"
  | "projects"
  | "education"
  | "skills"
  | "certifications"
  | "achievements"
  | "links";
type Education = { school: string; degree: string; year: string; details: string };
type Experience = { company: string; role: string; dates: string; bullets: string };
type Project = { name: string; tech: string; bullets: string };
type Certification = { name: string; issuer: string; date: string };
type ResumeData = {
  template: string;
  style: Style;
  name: string;
  email: string;
  phone: string;
  links: string;
  summary: string;
  education: Education[];
  experience: Experience[];
  projects: Project[];
  certifications: Certification[];
  skills: string;
  achievements: string;
  relevant_links: string;
  order: SectionId[];
};

const ALL_SECTIONS: { id: SectionId; label: string }[] = [
  { id: "summary", label: "Summary" },
  { id: "skills", label: "Technical skills" },
  { id: "experience", label: "Experience" },
  { id: "projects", label: "Projects" },
  { id: "education", label: "Education" },
  { id: "certifications", label: "Certifications" },
  { id: "achievements", label: "Achievements" },
  { id: "links", label: "Relevant links" },
];

// Role templates only change the order of sections and the default style. Your text is never changed.
const ROLE_TEMPLATES: { id: string; label: string; hint: string; style: Style; order: SectionId[] }[] = [
  {
    id: "software-engineer",
    label: "Software Engineer",
    hint: "Experience and projects first, then skills.",
    style: "classic",
    order: ["summary", "experience", "projects", "skills", "education", "certifications", "achievements", "links"],
  },
  {
    id: "backend",
    label: "Backend Developer",
    hint: "Skills and APIs or systems you built, near the top.",
    style: "classic",
    order: ["summary", "skills", "experience", "projects", "certifications", "education", "achievements", "links"],
  },
  {
    id: "full-stack",
    label: "Full Stack Developer",
    hint: "Projects that span frontend and backend come early.",
    style: "clean",
    order: ["summary", "skills", "projects", "experience", "education", "certifications", "achievements", "links"],
  },
  {
    id: "ai-ml",
    label: "AI / ML Engineer",
    hint: "Projects and models first, then certifications.",
    style: "clean",
    order: ["summary", "skills", "projects", "experience", "certifications", "education", "achievements", "links"],
  },
  {
    id: "fresh-graduate",
    label: "Fresh Graduate",
    hint: "Education and projects first, since you may have little experience.",
    style: "compact",
    order: ["summary", "education", "projects", "skills", "experience", "certifications", "achievements", "links"],
  },
];

const STYLES: { id: Style; label: string; font: string; size: number; gap: number; rule: boolean }[] = [
  { id: "classic", label: "Classic", font: "Georgia, 'Times New Roman', serif", size: 12.5, gap: 12, rule: true },
  { id: "clean", label: "Clean", font: "Arial, Helvetica, sans-serif", size: 12, gap: 10, rule: false },
  { id: "compact", label: "Compact", font: "Calibri, Arial, sans-serif", size: 11, gap: 6, rule: false },
];

const EMPTY: ResumeData = {
  template: ROLE_TEMPLATES[0].id,
  style: "classic",
  name: "",
  email: "",
  phone: "",
  links: "",
  summary: "",
  education: [],
  experience: [],
  projects: [],
  certifications: [],
  skills: "",
  achievements: "",
  relevant_links: "",
  order: ROLE_TEMPLATES[0].order,
};

// Older saves used the style names as template names, and had no section order. Handle both.
function loadData(raw: Partial<ResumeData>): ResumeData {
  const legacy = raw.template === "clean" || raw.template === "compact" || raw.template === "classic";
  const role = ROLE_TEMPLATES.find((t) => t.id === raw.template) ?? ROLE_TEMPLATES[0];
  const style = raw.style ?? (legacy ? (raw.template as Style) : role.style);
  return {
    ...EMPTY,
    ...raw,
    template: role.id,
    style,
    education: raw.education ?? [],
    experience: raw.experience ?? [],
    projects: raw.projects ?? [],
    certifications: raw.certifications ?? [],
    relevant_links: raw.relevant_links ?? "",
    order: Array.isArray(raw.order) && raw.order.length ? raw.order : role.order,
  };
}

// Splits text into lines, dropping any leading dash or bullet the user typed.
function lines(text: string): string[] {
  return text
    .split("\n")
    .map((l) => l.trim().replace(/^[-•*]\s*/, ""))
    .filter(Boolean);
}

function editItems<T>(list: T[], i: number, p: Partial<T>): T[] {
  return list.map((x, j) => (j === i ? { ...x, ...p } : x));
}

function removeAt<T>(list: T[], i: number): T[] {
  return list.filter((_, j) => j !== i);
}

const PLACEHOLDER_STYLE = {
  background: "#fef3c7",
  color: "#78350f",
  padding: "0 4px",
  borderRadius: 3,
  border: "1px dashed #b45309",
};

function Placeholder({ text }: { text: string }) {
  return <span style={PLACEHOLDER_STYLE}>[{text}]</span>;
}

function Bullets({ text }: { text: string }) {
  const items = lines(text);
  if (items.length === 0) return null;
  return (
    <ul style={{ margin: "4px 0 0 18px", padding: 0 }}>
      {items.map((b, i) => (
        <li key={i}>{b}</li>
      ))}
    </ul>
  );
}

function Preview({ d }: { d: ResumeData }) {
  const s = STYLES.find((x) => x.id === d.style) ?? STYLES[0];

  const heading = (label: string) => (
    <div
      style={{
        marginTop: s.gap,
        marginBottom: 4,
        fontWeight: 700,
        textTransform: "uppercase",
        letterSpacing: 0.6,
        fontSize: s.size,
        borderBottom: s.rule ? "1px solid #111" : undefined,
        paddingBottom: 2,
      }}
    >
      {label}
    </div>
  );

  // A section that is on the page but empty shows a clearly marked placeholder, so nothing is invented.
  const empty = (label: string, hint: string) => (
    <>
      {heading(label)}
      <div>
        <Placeholder text={hint} />
      </div>
    </>
  );

  function section(id: SectionId): ReactNode {
    switch (id) {
      case "summary":
        return d.summary.trim() ? (
          <>
            {heading("Summary")}
            <div>{d.summary}</div>
          </>
        ) : (
          empty("Summary", "Add 2 to 3 lines about you")
        );
      case "skills":
        return d.skills.trim() ? (
          <>
            {heading("Technical skills")}
            <div>{d.skills}</div>
          </>
        ) : (
          empty("Technical skills", "Add languages, frameworks and tools")
        );
      case "experience":
        return d.experience.length > 0 ? (
          <>
            {heading("Experience")}
            {d.experience.map((e, i) => (
              <div key={i} style={{ marginBottom: s.gap / 2 }}>
                <div style={{ fontWeight: 700 }}>
                  {[e.role, e.company].filter(Boolean).join(" · ") || <Placeholder text="Role and company" />}
                  {e.dates && <span style={{ fontWeight: 400 }}> | {e.dates}</span>}
                </div>
                <Bullets text={e.bullets} />
              </div>
            ))}
          </>
        ) : (
          empty("Experience", "Add internships or work experience")
        );
      case "projects":
        return d.projects.length > 0 ? (
          <>
            {heading("Projects")}
            {d.projects.map((p, i) => (
              <div key={i} style={{ marginBottom: s.gap / 2 }}>
                <div style={{ fontWeight: 700 }}>
                  {p.name || <Placeholder text="Project name" />}
                  {p.tech && <span style={{ fontWeight: 400 }}> | {p.tech}</span>}
                </div>
                <Bullets text={p.bullets} />
              </div>
            ))}
          </>
        ) : (
          empty("Projects", "Add a project with what you built")
        );
      case "education":
        return d.education.length > 0 ? (
          <>
            {heading("Education")}
            {d.education.map((e, i) => (
              <div key={i} style={{ marginBottom: s.gap / 2 }}>
                <div style={{ fontWeight: 700 }}>
                  {[e.degree, e.school, e.year].filter(Boolean).join(" · ") || <Placeholder text="Degree and college" />}
                </div>
                {e.details && <div>{e.details}</div>}
              </div>
            ))}
          </>
        ) : (
          empty("Education", "Add your degree and college")
        );
      case "certifications":
        return d.certifications.length > 0 ? (
          <>
            {heading("Certifications")}
            {d.certifications.map((c, i) => (
              <div key={i}>
                {[c.name, c.issuer, c.date].filter(Boolean).join(" · ") || <Placeholder text="Certification name" />}
              </div>
            ))}
          </>
        ) : (
          empty("Certifications", "Add certifications, or remove this section")
        );
      case "achievements":
        return lines(d.achievements).length > 0 ? (
          <>
            {heading("Achievements")}
            <Bullets text={d.achievements} />
          </>
        ) : (
          empty("Achievements", "Add an achievement with a result")
        );
      case "links":
        return lines(d.relevant_links).length > 0 ? (
          <>
            {heading("Links")}
            <div>{lines(d.relevant_links).join("  |  ")}</div>
          </>
        ) : (
          empty("Links", "Add GitHub, portfolio or project links")
        );
    }
  }

  const contact = [
    d.email || "Email",
    d.phone || "Phone",
    d.links || "GitHub or LinkedIn",
  ];

  return (
    <div
      id="resume-print"
      style={{
        background: "#fff",
        color: "#111",
        fontFamily: s.font,
        fontSize: s.size,
        lineHeight: 1.45,
        padding: "34px 40px",
        boxSizing: "border-box",
        width: "100%",
        maxWidth: "210mm",
        minHeight: "280mm",
        margin: "0 auto",
        borderRadius: 6,
      }}
    >
      <div style={{ textAlign: "center" }}>
        <div style={{ fontSize: s.size + 9, fontWeight: 700 }}>{d.name || <Placeholder text="Your name" />}</div>
        <div style={{ fontSize: s.size - 0.5 }}>
          {contact.map((c, i) => (
            <span key={i}>
              {i > 0 && "  |  "}
              {c === "Email" || c === "Phone" || c === "GitHub or LinkedIn" ? <Placeholder text={c} /> : c}
            </span>
          ))}
        </div>
      </div>

      {d.order.map((id) => (
        <div key={id}>{section(id)}</div>
      ))}
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  multi,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  multi?: boolean;
}) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
      <span className="muted" style={{ fontSize: 12 }}>{label}</span>
      {multi ? (
        <textarea className="textarea" style={{ minHeight: 80 }} value={value} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input className="input input-pill" value={value} onChange={(e) => onChange(e.target.value)} />
      )}
    </label>
  );
}

// Asks the AI to fix one section. You see the suggestion first, and nothing changes until you accept it.
function FixButton({
  section,
  text,
  onApply,
}: {
  section: "summary" | "experience" | "projects" | "achievements";
  text: string;
  onApply: (v: string) => void;
}) {
  const [instruction, setInstruction] = useState("Make it ATS-friendly and clearer.");
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function fix() {
    setBusy(true);
    setError("");
    setSuggestion(null);
    try {
      const r = await post<{ text: string }>("/api/resume-builder/fix", { section, text, instruction });
      setSuggestion(r.text);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div className="row wrap" style={{ gap: 6 }}>
        <input
          className="input input-pill"
          style={{ flex: 1, minWidth: 160, fontSize: 12 }}
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          aria-label="How should the AI fix this?"
        />
        <button type="button" className="btn btn-small" onClick={fix} disabled={busy || !text.trim()}>
          {busy ? "Fixing..." : "Fix with AI"}
        </button>
      </div>
      {error && <div className="error" style={{ fontSize: 12 }}>{error}</div>}
      {suggestion && (
        <div className="notice" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <pre style={{ margin: 0, whiteSpace: "pre-wrap", fontFamily: "inherit", fontSize: 13 }}>{suggestion}</pre>
          <div className="row" style={{ gap: 6 }}>
            <button
              type="button"
              className="btn btn-small btn-primary"
              onClick={() => {
                onApply(suggestion);
                setSuggestion(null);
              }}
            >
              Use this
            </button>
            <button type="button" className="btn btn-small" onClick={() => setSuggestion(null)}>
              Discard
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Card({
  title,
  onUp,
  onDown,
  onHide,
  children,
}: {
  title: string;
  onUp: () => void;
  onDown: () => void;
  onHide: () => void;
  children: ReactNode;
}) {
  return (
    <section className="card" style={{ gap: 10, minWidth: 0 }}>
      <div className="row row-between wrap">
        <div className="label">{title}</div>
        <div className="row" style={{ gap: 6 }}>
          <button type="button" className="btn btn-small" onClick={onUp} aria-label={`Move ${title} up`}>Up</button>
          <button type="button" className="btn btn-small" onClick={onDown} aria-label={`Move ${title} down`}>Down</button>
          <button type="button" className="btn btn-small" onClick={onHide} aria-label={`Hide ${title} from the resume`}>Hide</button>
        </div>
      </div>
      {children}
    </section>
  );
}

export default function ResumeBuilder() {
  const [data, setData] = useState<ResumeData>(EMPTY);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  useEffect(() => {
    get<Partial<ResumeData>>("/api/resume-builder")
      .then((raw) => setData(loadData(raw)))
      .catch((err) => setError(errorMessage(err)));
  }, []);

  function set<K extends keyof ResumeData>(key: K, value: ResumeData[K]) {
    setData((d) => ({ ...d, [key]: value }) as ResumeData);
  }

  function move(id: SectionId, direction: -1 | 1) {
    const i = data.order.indexOf(id);
    const j = i + direction;
    if (i < 0 || j < 0 || j >= data.order.length) return;
    const next = [...data.order];
    [next[i], next[j]] = [next[j], next[i]];
    set("order", next);
  }

  function hide(id: SectionId) {
    set("order", data.order.filter((x) => x !== id));
  }

  function show(id: SectionId) {
    set("order", [...data.order, id]);
  }

  function applyRoleTemplate(id: string) {
    const role = ROLE_TEMPLATES.find((t) => t.id === id) ?? ROLE_TEMPLATES[0];
    setData((d) => ({ ...d, template: role.id, order: role.order, style: role.style }));
  }

  async function save() {
    setBusy("save");
    setError("");
    setNotice("");
    try {
      await patch("/api/resume-builder", data);
      setNotice("Draft saved. Your text is unchanged; only the layout was saved.");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }

  async function useAsResume() {
    setBusy("use");
    setError("");
    setNotice("");
    try {
      await patch("/api/resume-builder", data);
      const r = await post<{ chunks: number }>("/api/resume-builder/use", {});
      setNotice(`Saved and used as your resume (${r.chunks} parts). The AI now reads this version.`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy("");
    }
  }

  const role = ROLE_TEMPLATES.find((t) => t.id === data.template) ?? ROLE_TEMPLATES[0];
  const hidden = ALL_SECTIONS.filter((s) => !data.order.includes(s.id));
  const missingNeeded = [
    !data.name && "name",
    !data.email && "email",
  ].filter(Boolean) as string[];

  function renderSection(id: SectionId): ReactNode {
    const title = ALL_SECTIONS.find((s) => s.id === id)?.label ?? id;
    const controls = {
      onUp: () => move(id, -1),
      onDown: () => move(id, 1),
      onHide: () => hide(id),
    };

    switch (id) {
      case "summary":
        return (
          <Card title={title} {...controls}>
            <Field label="2 to 3 lines about you" value={data.summary} onChange={(v) => set("summary", v)} multi />
            <FixButton section="summary" text={data.summary} onApply={(v) => set("summary", v)} />
          </Card>
        );
      case "skills":
        return (
          <Card title={title} {...controls}>
            <Field
              label="Languages, frameworks and tools, separated by commas"
              value={data.skills}
              onChange={(v) => set("skills", v)}
              multi
            />
          </Card>
        );
      case "experience":
        return (
          <Card title={title} {...controls}>
            {data.experience.map((e, i) => (
              <div key={i} className="card" style={{ gap: 8, padding: 12 }}>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 8 }}>
                  <Field label="Company" value={e.company} onChange={(v) => set("experience", editItems(data.experience, i, { company: v }))} />
                  <Field label="Role" value={e.role} onChange={(v) => set("experience", editItems(data.experience, i, { role: v }))} />
                  <Field label="Dates" value={e.dates} onChange={(v) => set("experience", editItems(data.experience, i, { dates: v }))} />
                </div>
                <Field label="What you did (one bullet per line)" value={e.bullets} onChange={(v) => set("experience", editItems(data.experience, i, { bullets: v }))} multi />
                <FixButton section="experience" text={e.bullets} onApply={(v) => set("experience", editItems(data.experience, i, { bullets: v }))} />
                <div>
                  <button className="btn btn-small btn-danger" onClick={() => set("experience", removeAt(data.experience, i))}>
                    Remove this entry
                  </button>
                </div>
              </div>
            ))}
            <div>
              <button
                className="btn btn-small"
                disabled={data.experience.length >= 8}
                onClick={() => set("experience", [...data.experience, { company: "", role: "", dates: "", bullets: "" }])}
              >
                Add experience
              </button>
            </div>
          </Card>
        );
      case "projects":
        return (
          <Card title={title} {...controls}>
            {data.projects.map((p, i) => (
              <div key={i} className="card" style={{ gap: 8, padding: 12 }}>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 8 }}>
                  <Field label="Project name" value={p.name} onChange={(v) => set("projects", editItems(data.projects, i, { name: v }))} />
                  <Field label="Tech used" value={p.tech} onChange={(v) => set("projects", editItems(data.projects, i, { tech: v }))} />
                </div>
                <Field label="What it does and the result (one bullet per line)" value={p.bullets} onChange={(v) => set("projects", editItems(data.projects, i, { bullets: v }))} multi />
                <FixButton section="projects" text={p.bullets} onApply={(v) => set("projects", editItems(data.projects, i, { bullets: v }))} />
                <div>
                  <button className="btn btn-small btn-danger" onClick={() => set("projects", removeAt(data.projects, i))}>
                    Remove this entry
                  </button>
                </div>
              </div>
            ))}
            <div>
              <button
                className="btn btn-small"
                disabled={data.projects.length >= 8}
                onClick={() => set("projects", [...data.projects, { name: "", tech: "", bullets: "" }])}
              >
                Add project
              </button>
            </div>
          </Card>
        );
      case "education":
        return (
          <Card title={title} {...controls}>
            {data.education.map((e, i) => (
              <div key={i} className="card" style={{ gap: 8, padding: 12 }}>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 8 }}>
                  <Field label="College" value={e.school} onChange={(v) => set("education", editItems(data.education, i, { school: v }))} />
                  <Field label="Degree and branch" value={e.degree} onChange={(v) => set("education", editItems(data.education, i, { degree: v }))} />
                  <Field label="Year" value={e.year} onChange={(v) => set("education", editItems(data.education, i, { year: v }))} />
                </div>
                <Field label="Extra details (CGPA, coursework)" value={e.details} onChange={(v) => set("education", editItems(data.education, i, { details: v }))} />
                <div>
                  <button className="btn btn-small btn-danger" onClick={() => set("education", removeAt(data.education, i))}>
                    Remove this entry
                  </button>
                </div>
              </div>
            ))}
            <div>
              <button
                className="btn btn-small"
                disabled={data.education.length >= 6}
                onClick={() => set("education", [...data.education, { school: "", degree: "", year: "", details: "" }])}
              >
                Add education
              </button>
            </div>
          </Card>
        );
      case "certifications":
        return (
          <Card title={title} {...controls}>
            {data.certifications.map((c, i) => (
              <div key={i} className="card" style={{ gap: 8, padding: 12 }}>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 8 }}>
                  <Field label="Certification" value={c.name} onChange={(v) => set("certifications", editItems(data.certifications, i, { name: v }))} />
                  <Field label="Issued by" value={c.issuer} onChange={(v) => set("certifications", editItems(data.certifications, i, { issuer: v }))} />
                  <Field label="Date" value={c.date} onChange={(v) => set("certifications", editItems(data.certifications, i, { date: v }))} />
                </div>
                <div>
                  <button className="btn btn-small btn-danger" onClick={() => set("certifications", removeAt(data.certifications, i))}>
                    Remove this entry
                  </button>
                </div>
              </div>
            ))}
            <div>
              <button
                className="btn btn-small"
                disabled={data.certifications.length >= 8}
                onClick={() => set("certifications", [...data.certifications, { name: "", issuer: "", date: "" }])}
              >
                Add certification
              </button>
            </div>
          </Card>
        );
      case "achievements":
        return (
          <Card title={title} {...controls}>
            <Field label="Achievements (one per line)" value={data.achievements} onChange={(v) => set("achievements", v)} multi />
            <FixButton section="achievements" text={data.achievements} onApply={(v) => set("achievements", v)} />
          </Card>
        );
      case "links":
        return (
          <Card title={title} {...controls}>
            <Field label="Relevant links, one per line (GitHub, portfolio, project demo)" value={data.relevant_links} onChange={(v) => set("relevant_links", v)} multi />
          </Card>
        );
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <style>{`@page { size: A4; margin: 12mm; }
      @media print {
        body * { visibility: hidden; }
        #resume-print, #resume-print * { visibility: visible; }
        #resume-print { position: absolute; left: 0; top: 0; width: 100%; max-width: none; min-height: 0; }
      }`}</style>

      {error && <div className="error">{error}</div>}
      {notice && <div className="notice">{notice}</div>}

      <section className="card" style={{ gap: 12 }}>
        <div className="label">Choose a role</div>
        <div className="row wrap" style={{ gap: 8 }}>
          {ROLE_TEMPLATES.map((t) => (
            <button
              key={t.id}
              className={`chip ${data.template === t.id ? "on" : ""}`}
              onClick={() => applyRoleTemplate(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="muted" style={{ fontSize: 13 }}>
          {role.hint} Switching roles only moves sections around. Nothing you typed is removed.
        </div>

        <div className="label">Style</div>
        <div className="row wrap" style={{ gap: 8 }}>
          {STYLES.map((s) => (
            <button key={s.id} className={`chip ${data.style === s.id ? "on" : ""}`} onClick={() => set("style", s.id)}>
              {s.label}
            </button>
          ))}
        </div>

        {hidden.length > 0 && (
          <>
            <div className="label">Add a section back</div>
            <div className="row wrap" style={{ gap: 8 }}>
              {hidden.map((s) => (
                <button key={s.id} className="chip" onClick={() => show(s.id)}>
                  + {s.label}
                </button>
              ))}
            </div>
          </>
        )}

        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn btn-small" onClick={() => window.print()}>Print or save as PDF</button>
          <button className="btn btn-small" onClick={save} disabled={busy !== ""}>
            {busy === "save" ? "Saving..." : "Save draft"}
          </button>
          <button className="btn btn-primary btn-small" onClick={useAsResume} disabled={busy !== ""}>
            {busy === "use" ? "Using..." : "Use as my resume"}
          </button>
        </div>
        {missingNeeded.length > 0 && (
          <div className="muted" style={{ fontSize: 12 }}>
            Still missing: {missingNeeded.join(", ")}. Highlighted [brackets] in the preview are placeholders for you to fill in.
          </div>
        )}
      </section>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: 16, alignItems: "start" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 14, minWidth: 0 }}>
          <section className="card" style={{ gap: 10, minWidth: 0 }}>
            <div className="label">Personal information</div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 10 }}>
              <Field label="Full name" value={data.name} onChange={(v) => set("name", v)} />
              <Field label="Email" value={data.email} onChange={(v) => set("email", v)} />
              <Field label="Phone" value={data.phone} onChange={(v) => set("phone", v)} />
              <Field label="Links (GitHub, LinkedIn)" value={data.links} onChange={(v) => set("links", v)} />
            </div>
          </section>

          {data.order.map((id) => (
            <div key={id}>{renderSection(id)}</div>
          ))}
        </div>

        <div className="card" style={{ background: "var(--surface-2)", padding: 16, minWidth: 0, overflow: "auto" }}>
          <Preview d={data} />
        </div>
      </div>
    </div>
  );
}