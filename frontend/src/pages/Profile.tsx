import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { errorMessage, get, patch, post } from "../api";
import { Heading } from "../components/Shell";
import "./profile.css";

type Account = {
  id: number;
  email: string;
  plan: string;
  daily_free_answers: number | null;
  chat_summary: string;
};

type ProfileData = {
  full_name: string;
  college: string;
  degree: string;
  graduation_year: string;
  target_roles: string;
  skills: string;
  projects: string;
  experience: string;
  about: string;
};

const EMPTY_PROFILE: ProfileData = {
  full_name: "",
  college: "",
  degree: "",
  graduation_year: "",
  target_roles: "",
  skills: "",
  projects: "",
  experience: "",
  about: "",
};

const FIELDS: { key: keyof ProfileData; label: string; hint: string; multi?: boolean }[] = [
  { key: "full_name", label: "Full name", hint: "As you want it on your resume" },
  { key: "college", label: "College", hint: "e.g. JNTUA, Anantapur" },
  { key: "degree", label: "Degree and branch", hint: "e.g. B.Tech, Computer Science" },
  { key: "graduation_year", label: "Graduation year", hint: "e.g. 2026" },
  { key: "target_roles", label: "Roles I want", hint: "e.g. Software Engineer, Data Analyst", multi: true },
  { key: "skills", label: "Skills", hint: "Languages, frameworks and tools you have used", multi: true },
  { key: "projects", label: "Projects", hint: "What each project does, the tech used, and its results", multi: true },
  { key: "experience", label: "Internships and work", hint: "Roles, companies, dates, and what you did", multi: true },
  { key: "about", label: "About me", hint: "Anything else the AI should know about you", multi: true },
];

type ProfileSection = "personal" | "career" | "resume" | "coach" | "account";

const SECTIONS: {
  id: ProfileSection;
  label: string;
  caption: string;
  title: string;
  description: string;
}[] = [
  {
    id: "personal",
    label: "Personal",
    caption: "Your background",
    title: "The essentials",
    description: "Add details the coach can use when helping with your resume and applications.",
  },
  {
    id: "career",
    label: "Career goals",
    caption: "Your next move",
    title: "Choose your direction",
    description: "Tell the coach what roles you want and which skills and projects show your strengths.",
  },
  {
    id: "resume",
    label: "Resume",
    caption: "Your experience",
    title: "Give your coach context",
    description: "Save your resume so practice questions and job matches can use your experience.",
  },
  {
    id: "coach",
    label: "Coach memory",
    caption: "Your context",
    title: "What your coach remembers",
    description: "A quick view of the long-term context the coach has saved from your conversations.",
  },
  {
    id: "account",
    label: "Account",
    caption: "Plan and access",
    title: "Your account",
    description: "Review your plan and manage your sign-in.",
  },
];

const SECTION_FIELDS: Partial<Record<ProfileSection, (keyof ProfileData)[]>> = {
  personal: ["full_name", "college", "degree", "graduation_year"],
  career: ["target_roles", "skills", "projects", "experience", "about"],
};

export default function Profile({
  onLogout,
  onOpenSettings,
}: {
  onLogout: () => void;
  onOpenSettings: () => void;
}) {
  const [account, setAccount] = useState<Account | null>(null);
  const [profile, setProfile] = useState<ProfileData>(EMPTY_PROFILE);
  const [avatarData, setAvatarData] = useState("");
  const [resume, setResume] = useState("");
  const [resumeParts, setResumeParts] = useState(0);
  const [activeSection, setActiveSection] = useState<ProfileSection>("personal");
  const [showAvatarPreview, setShowAvatarPreview] = useState(false);
  const [saving, setSaving] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    Promise.all([
      get<Account>("/api/account"),
      get<ProfileData>("/api/profile"),
      get<{ chunks: number; text: string }>("/api/resume"),
      get<{ avatar_data: string }>("/api/profile/settings"),
    ])
      .then(([accountData, profileData, resumeData, settingsData]) => {
        setAccount(accountData);
        setProfile(profileData);
        setResume(resumeData.text);
        setResumeParts(resumeData.chunks);
        setAvatarData(settingsData.avatar_data);
      })
      .catch((err) => setError(errorMessage(err)));
  }, []);

  useEffect(() => {
    if (!showAvatarPreview) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setShowAvatarPreview(false);
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [showAvatarPreview]);

  async function saveProfile(event: FormEvent) {
    event.preventDefault();
    setSaving("profile");
    setError("");
    setNotice("");
    try {
      await patch("/api/profile", profile);
      setNotice("Details saved. The AI uses them for job matches and coaching.");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving("");
    }
  }

  async function saveResume() {
    if (!resume.trim()) return;
    setSaving("resume");
    setError("");
    setNotice("");
    try {
      const saved = await post<{ chunks: number }>("/api/resume", { text: resume });
      setResumeParts(saved.chunks);
      setNotice("Resume saved. The AI can now read it.");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving("");
    }
  }

  const completedFields = Object.values(profile).filter((value) => value.trim()).length + (resume.trim() ? 1 : 0);
  const completion = Math.round((completedFields / 10) * 100);
  const initials = profile.full_name.trim()
    ? profile.full_name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase()
    : account?.email.slice(0, 1).toUpperCase() ?? "U";
  const currentSection = SECTIONS.find((section) => section.id === activeSection) ?? SECTIONS[0];
  const sectionFields = SECTION_FIELDS[activeSection];

  return (
    <div className="profile-page">
      <Heading label="YOUR SPACE" title="Profile" />
      {error && <div className="error">{error}</div>}
      {notice && <div className="notice">{notice}</div>}
      {!account && !error && <div className="muted">Loading your profile...</div>}

      {account && (
        <>
          <section className="profile-hero">
            <div className="profile-identity">
              {avatarData ? (
                <button
                  type="button"
                  className="profile-avatar profile-avatar-clickable"
                  onClick={() => setShowAvatarPreview(true)}
                  aria-label="View profile photo"
                  title="View profile photo"
                >
                  <img src={avatarData} alt="" />
                </button>
              ) : (
                <div className="profile-avatar" aria-hidden="true">{initials}</div>
              )}
              <div className="profile-identity-copy">
                <span className="profile-kicker">YOUR CAREER WORKSPACE</span>
                <h2>{profile.full_name || "Make your profile stand out"}</h2>
                <p>{account.email}</p>
                <button className="btn btn-small profile-avatar-edit" onClick={onOpenSettings}>
                  Adjust photo
                </button>
              </div>
            </div>
            <div className="profile-progress-card">
              <div className="profile-progress-heading">
                <span>Profile progress</span>
                <strong>{completion}%</strong>
              </div>
              <div className="profile-progress-track" aria-label={`${completion}% profile complete`}>
                <span style={{ width: `${completion}%` }} />
              </div>
              <p>{completedFields} of 10 details added</p>
            </div>
            <div className="profile-hero-orb" aria-hidden="true" />
          </section>

          <div className="profile-layout">
            <nav className="profile-menu" role="tablist" aria-label="Profile sections">
              <div className="profile-menu-label">PROFILE</div>
              {SECTIONS.map((section, index) => (
                <button
                  key={section.id}
                  type="button"
                  className={`profile-menu-item ${activeSection === section.id ? "active" : ""}`}
                  role="tab"
                  aria-selected={activeSection === section.id}
                  aria-controls="profile-section-panel"
                  onClick={() => setActiveSection(section.id)}
                >
                  <span className="profile-menu-number">{String(index + 1).padStart(2, "0")}</span>
                  <span className="profile-menu-text">
                    <strong>{section.label}</strong>
                    <small>{section.caption}</small>
                  </span>
                  <span className="profile-menu-arrow" aria-hidden="true">›</span>
                </button>
              ))}
              <div className="profile-menu-note">Manage account security and personal details in Settings.</div>
            </nav>

            <section
              className="profile-panel"
              id="profile-section-panel"
              role="tabpanel"
              aria-label={currentSection.label}
            >
              <div className="profile-panel-heading">
                <span className="profile-kicker">{currentSection.caption}</span>
                <h2>{currentSection.title}</h2>
                <p>{currentSection.description}</p>
              </div>

              {sectionFields && (
                <form className="profile-form" onSubmit={saveProfile}>
                  <div className="profile-fields">
                    {FIELDS.filter((field) => sectionFields.includes(field.key)).map((field) => (
                      <label key={field.key} className={`profile-field ${field.multi ? "wide" : ""}`}>
                        <span>{field.label}</span>
                        {field.multi ? (
                          <textarea
                            className="textarea"
                            placeholder={field.hint}
                            value={profile[field.key]}
                            onChange={(event) => setProfile({ ...profile, [field.key]: event.target.value })}
                          />
                        ) : (
                          <input
                            className="input input-pill"
                            placeholder={field.hint}
                            value={profile[field.key]}
                            onChange={(event) => setProfile({ ...profile, [field.key]: event.target.value })}
                          />
                        )}
                      </label>
                    ))}
                  </div>
                  <div className="profile-form-footer">
                    <span>Only share details you’re comfortable using for coaching.</span>
                    <button className="btn btn-primary" type="submit" disabled={saving !== ""}>
                      {saving === "profile" ? "Saving..." : "Save changes"}
                    </button>
                  </div>
                </form>
              )}

              {activeSection === "resume" && (
                <div className="profile-resume">
                  <div className="profile-info-tile">
                    <span className="profile-info-icon" aria-hidden="true">CV</span>
                    <div>
                      <strong>{resumeParts ? "Resume saved" : "No resume added yet"}</strong>
                      <p>
                        {resumeParts
                          ? `Your resume is available to the coach in ${resumeParts} parts. Saving replaces the existing version.`
                          : "Paste your resume text below to personalize practice and job matches."}
                      </p>
                    </div>
                  </div>
                  <label className="profile-field">
                    <span>Resume text</span>
                    <textarea
                      className="textarea profile-resume-input"
                      placeholder="Paste your resume text here"
                      value={resume}
                      onChange={(event) => setResume(event.target.value)}
                    />
                  </label>
                  <div className="profile-form-footer">
                    <span>Save a new version whenever your experience changes.</span>
                    <button
                      className="btn btn-primary"
                      onClick={saveResume}
                      disabled={saving !== "" || !resume.trim()}
                    >
                      {saving === "resume" ? "Saving..." : "Save resume"}
                    </button>
                  </div>
                </div>
              )}

              {activeSection === "coach" && (
                <div className="profile-memory">
                  <span className="profile-memory-mark" aria-hidden="true">AI</span>
                  <div>
                    <span className="profile-kicker">LONG-TERM CONTEXT</span>
                    <p>{account.chat_summary || "Nothing saved yet. As your conversations grow, the coach can keep a short summary here."}</p>
                  </div>
                </div>
              )}

              {activeSection === "account" && (
                <div className="profile-account">
                  <div className="profile-account-card">
                    <span className="profile-kicker">SIGNED IN AS</span>
                    <strong>{account.email}</strong>
                    <span className="muted">Account ID {account.id}</span>
                  </div>
                  <div className="profile-account-card profile-plan-card">
                    <span className="profile-kicker">CURRENT PLAN</span>
                    <strong className="profile-plan-name">{account.plan}</strong>
                    <p>
                      {account.daily_free_answers !== null
                        ? `Up to ${account.daily_free_answers} scored answers a day on the free plan.`
                        : "No daily limit."}
                    </p>
                    <small>Premium plans aren't connected yet. Everyone is on the free plan for now.</small>
                  </div>
                  <button className="btn btn-danger profile-signout" onClick={onLogout}>Sign out</button>
                </div>
              )}
            </section>
          </div>
        </>
      )}

      {showAvatarPreview && avatarData && (
        <div
          className="profile-avatar-preview-backdrop"
          role="presentation"
          onClick={() => setShowAvatarPreview(false)}
        >
          <div
            className="profile-avatar-preview-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Profile photo preview"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setShowAvatarPreview(false)}
              aria-label="Close avatar preview"
            >
              ×
            </button>
            <img src={avatarData} alt="Profile photo" />
            <p>Click outside or press Escape to close.</p>
          </div>
        </div>
      )}
    </div>
  );
}
