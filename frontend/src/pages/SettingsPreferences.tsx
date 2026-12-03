import { useEffect, useState } from "react";
import { errorMessage, get, patch } from "../api";
import { setCachedPreferences } from "../preferences";
import "./settings-preferences.css";

type PreferenceValue = string | number | boolean;
type PreferencesData = Record<string, PreferenceValue>;
type PreferenceOption = { value: string | number; label: string };
type PreferenceField = {
  key: string;
  label: string;
  kind: "toggle" | "select" | "range";
  options?: PreferenceOption[];
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
};
type PreferenceSection = {
  title: string;
  description: string;
  fields: PreferenceField[];
  actions?: string[];
};

const DEFAULT_PREFERENCES: PreferencesData = {
  interview_duration_minutes: 30,
  questions_per_interview: 10,
  easy_questions: 3,
  medium_questions: 4,
  hard_questions: 3,
  interview_timer_enabled: true,
  hints_enabled: true,
  allow_question_skipping: true,
  automatic_next_question: false,
  follow_up_questions_enabled: true,
  score_timing: "at_end",
  real_time_feedback_enabled: true,
  adaptive_difficulty: true,
  identify_weak_topics: true,
  questions_from_mistakes: true,
  remember_interview_performance: true,
  daily_practice_recommendations: true,
  avoid_recent_questions: true,
  company_specific_patterns: false,
  questions_from_resume: true,
  feedback_detail: "detailed",
  evaluation_strictness: "balanced",
  evaluate_coding: true,
  evaluate_communication: true,
  evaluate_problem_solving: true,
  evaluate_answer_structure: true,
  evaluate_confidence_clarity: true,
  show_ideal_answers: true,
  show_sample_answers: true,
  show_improvement_suggestions: true,
  default_programming_language: "Python",
  editor_theme: "dark",
  editor_font_size: 14,
  code_autocomplete: true,
  syntax_highlighting: true,
  line_numbers: true,
  automatic_code_execution: false,
  default_coding_difficulty: "medium",
  coding_time_limit_minutes: 30,
  preferred_speaking_language: "English",
  speech_recognition_language: "English",
  speech_to_text_captions: true,
  interviewer_voice: "default",
  interviewer_speaking_speed: 1,
  subtitles_enabled: true,
  voice_answers_enabled: true,
  pronunciation_feedback: false,
  automatically_save_sessions: true,
  automatically_save_coding_solutions: true,
  keep_interview_history: true,
  recording_retention_days: 30,
  keyboard_navigation: true,
  reduced_animations: false,
  high_contrast_mode: false,
  screen_reader_support: true,
  accessibility_text_size: 14,
  accessibility_audio_captions: true,
  focus_mode: false,
  default_dashboard_page: "dashboard",
  default_interview_mode: "text",
  default_interview_difficulty: "medium",
  preferred_ai_response_language: "English",
  data_synchronization: true,
  beta_features: false,
};

const options = (...values: (string | number)[]): PreferenceOption[] =>
  values.map((value) => ({ value, label: String(value) }));
const languageOptions = options("English", "Hindi", "Spanish", "French", "German", "Japanese", "Mandarin");
const difficultyOptions = options("easy", "medium", "hard");

const SECTIONS: PreferenceSection[] = [
  {
    title: "Interview experience",
    description: "Control the format and pacing of mock interviews.",
    fields: [
      { key: "interview_duration_minutes", label: "Interview duration", kind: "select", options: options(15, 30, 45, 60) },
      { key: "questions_per_interview", label: "Questions per interview", kind: "select", options: options(5, 8, 10, 12, 15, 20) },
      { key: "easy_questions", label: "Easy questions", kind: "select", options: options(0, 1, 2, 3, 4, 5, 10) },
      { key: "medium_questions", label: "Medium questions", kind: "select", options: options(0, 1, 2, 3, 4, 5, 10) },
      { key: "hard_questions", label: "Hard questions", kind: "select", options: options(0, 1, 2, 3, 4, 5, 10) },
      { key: "interview_timer_enabled", label: "Enable interview timer", kind: "toggle" },
      { key: "hints_enabled", label: "Enable hints", kind: "toggle" },
      { key: "allow_question_skipping", label: "Allow skipping questions", kind: "toggle" },
      { key: "automatic_next_question", label: "Automatically move to the next question", kind: "toggle" },
      { key: "follow_up_questions_enabled", label: "Enable follow-up questions", kind: "toggle" },
      { key: "score_timing", label: "Show scores", kind: "select", options: [{ value: "after_each", label: "After each question" }, { value: "at_end", label: "At the end" }] },
      { key: "real_time_feedback_enabled", label: "Enable real-time feedback", kind: "toggle" },
    ],
  },
  {
    title: "AI learning & personalization",
    description: "Choose how future coaching should be personalized.",
    fields: [
      { key: "adaptive_difficulty", label: "Adapt difficulty based on performance", kind: "toggle" },
      { key: "identify_weak_topics", label: "Identify weak topics automatically", kind: "toggle" },
      { key: "questions_from_mistakes", label: "Generate questions from previous mistakes", kind: "toggle" },
      { key: "remember_interview_performance", label: "Remember previous interview performance", kind: "toggle" },
      { key: "daily_practice_recommendations", label: "Personalized daily practice recommendations", kind: "toggle" },
      { key: "avoid_recent_questions", label: "Avoid recently answered questions", kind: "toggle" },
      { key: "company_specific_patterns", label: "Focus on company-specific patterns", kind: "toggle" },
      { key: "questions_from_resume", label: "Generate questions from uploaded resumes", kind: "toggle" },
    ],
  },
  {
    title: "Feedback & evaluation",
    description: "Set the style and criteria for interview feedback.",
    fields: [
      { key: "feedback_detail", label: "Feedback detail", kind: "select", options: [{ value: "basic", label: "Basic" }, { value: "detailed", label: "Detailed" }, { value: "comprehensive", label: "Comprehensive" }] },
      { key: "evaluation_strictness", label: "Evaluation strictness", kind: "select", options: [{ value: "relaxed", label: "Relaxed" }, { value: "balanced", label: "Balanced" }, { value: "strict", label: "Strict" }] },
      { key: "evaluate_coding", label: "Evaluate coding", kind: "toggle" },
      { key: "evaluate_communication", label: "Evaluate communication", kind: "toggle" },
      { key: "evaluate_problem_solving", label: "Evaluate problem solving", kind: "toggle" },
      { key: "evaluate_answer_structure", label: "Evaluate answer structure", kind: "toggle" },
      { key: "evaluate_confidence_clarity", label: "Assess confidence and clarity", kind: "toggle" },
      { key: "show_ideal_answers", label: "Show ideal answers after evaluation", kind: "toggle" },
      { key: "show_sample_answers", label: "Show sample answers", kind: "toggle" },
      { key: "show_improvement_suggestions", label: "Provide improvement suggestions", kind: "toggle" },
    ],
  },
  {
    title: "Coding environment",
    description: "Save your preferred editor and coding-question defaults.",
    fields: [
      { key: "default_programming_language", label: "Default programming language", kind: "select", options: options("Python", "Java", "C++", "JavaScript", "TypeScript", "C#", "Go", "SQL") },
      { key: "editor_theme", label: "Editor theme", kind: "select", options: [{ value: "dark", label: "Dark" }, { value: "light", label: "Light" }, { value: "system", label: "System" }] },
      { key: "editor_font_size", label: "Font size", kind: "range", min: 12, max: 24, step: 1, suffix: "px" },
      { key: "code_autocomplete", label: "Enable autocomplete", kind: "toggle" },
      { key: "syntax_highlighting", label: "Enable syntax highlighting", kind: "toggle" },
      { key: "line_numbers", label: "Show line numbers", kind: "toggle" },
      { key: "automatic_code_execution", label: "Enable automatic code execution", kind: "toggle" },
      { key: "default_coding_difficulty", label: "Default coding difficulty", kind: "select", options: difficultyOptions },
      { key: "coding_time_limit_minutes", label: "Coding question time limit", kind: "select", options: options(15, 30, 45, 60) },
    ],
  },
  {
    title: "Speech & communication",
    description: "Choose language and voice preferences for spoken practice.",
    fields: [
      { key: "preferred_speaking_language", label: "Preferred speaking language", kind: "select", options: languageOptions },
      { key: "speech_recognition_language", label: "Speech recognition language", kind: "select", options: languageOptions },
      { key: "speech_to_text_captions", label: "Enable speech-to-text captions", kind: "toggle" },
      { key: "interviewer_voice", label: "AI interviewer voice", kind: "select", options: [{ value: "default", label: "Default" }, { value: "warm", label: "Warm" }, { value: "clear", label: "Clear" }] },
      { key: "interviewer_speaking_speed", label: "AI interviewer speaking speed", kind: "range", min: 0.75, max: 1.5, step: 0.05, suffix: "×" },
      { key: "subtitles_enabled", label: "Enable subtitles", kind: "toggle" },
      { key: "voice_answers_enabled", label: "Enable voice-based answers", kind: "toggle" },
      { key: "pronunciation_feedback", label: "Enable pronunciation feedback", kind: "toggle" },
    ],
  },
  {
    title: "Data & history",
    description: "Choose how practice data should be retained.",
    fields: [
      { key: "automatically_save_sessions", label: "Automatically save interview sessions", kind: "toggle" },
      { key: "automatically_save_coding_solutions", label: "Automatically save coding solutions", kind: "toggle" },
      { key: "keep_interview_history", label: "Keep interview history", kind: "toggle" },
      { key: "recording_retention_days", label: "Recording retention", kind: "select", options: [{ value: 7, label: "7 days" }, { value: 30, label: "30 days" }, { value: 90, label: "90 days" }, { value: 365, label: "1 year" }, { value: 0, label: "Never" }] },
    ],
    actions: [
      "Clear individual interview records",
      "Export interview reports as PDF",
      "Download interview history",
      "Manage uploaded resumes",
      "Delete uploaded files",
    ],
  },
  {
    title: "Accessibility",
    description: "Save accessibility and focus preferences.",
    fields: [
      { key: "keyboard_navigation", label: "Keyboard navigation", kind: "toggle" },
      { key: "reduced_animations", label: "Reduce animations", kind: "toggle" },
      { key: "high_contrast_mode", label: "High contrast mode", kind: "toggle" },
      { key: "screen_reader_support", label: "Screen reader support", kind: "toggle" },
      { key: "accessibility_text_size", label: "Text size", kind: "select", options: options(12, 14, 16, 18, 20) },
      { key: "accessibility_audio_captions", label: "Captions for audio", kind: "toggle" },
      { key: "focus_mode", label: "Focus mode", kind: "toggle" },
    ],
  },
  {
    title: "Advanced",
    description: "Set defaults and choose whether to receive new features.",
    fields: [
      { key: "default_dashboard_page", label: "Default dashboard page", kind: "select", options: [{ value: "dashboard", label: "Dashboard" }, { value: "questions", label: "Questions" }, { value: "fundamentals", label: "Fundamentals" }, { value: "interview", label: "Interview" }, { value: "coding", label: "Coding" }, { value: "progress", label: "Progress" }] },
      { key: "default_interview_mode", label: "Default interview mode", kind: "select", options: [{ value: "text", label: "Text" }, { value: "voice", label: "Voice" }, { value: "video", label: "Video" }] },
      { key: "default_interview_difficulty", label: "Default interview difficulty", kind: "select", options: difficultyOptions },
      { key: "preferred_ai_response_language", label: "Preferred AI response language", kind: "select", options: languageOptions },
      { key: "data_synchronization", label: "Data synchronization", kind: "toggle" },
      { key: "beta_features", label: "Enable beta features", kind: "toggle" },
    ],
    actions: ["Connected accounts", "API integrations"],
  },
];

// Sections whose settings already take effect. The rest are saved for features not yet connected.
const ACTIVE_SECTIONS = new Set(["Accessibility", "Advanced"]);

export default function SettingsPreferences() {
  const [preferences, setPreferences] = useState<PreferencesData>(DEFAULT_PREFERENCES);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    get<PreferencesData>("/api/profile/preferences")
      .then((saved) => setPreferences({ ...DEFAULT_PREFERENCES, ...saved }))
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, []);

  async function save(next: PreferencesData) {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const saved = await patch<PreferencesData>("/api/profile/preferences", next);
      setPreferences(saved);
      setCachedPreferences(saved);
      setNotice("Preferences saved. They will be used as related features become available.");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  function changeValue(key: string, value: PreferenceValue) {
    setPreferences((current) => ({ ...current, [key]: value }));
    setNotice("");
  }

  return (
    <section className="settings-preferences-card">
      <div className="settings-preferences-heading">
        <div>
          <span className="settings-eyebrow">PERSONALIZE CLARIVOX</span>
          <h2>Interview &amp; app preferences</h2>
        </div>
        <button
          className="btn btn-small"
          type="button"
          disabled={loading || saving}
          onClick={() => void save(DEFAULT_PREFERENCES)}
        >
          Reset to defaults
        </button>
      </div>
      <p className="settings-preferences-notice">
        Preferences are saved to your account. Sections marked Active take effect now; the others are saved for features that are not connected yet.
      </p>
      {error && <div className="error">{error}</div>}
      {notice && <div className="notice">{notice}</div>}
      {loading ? (
        <p className="muted">Loading preferences...</p>
      ) : (
        <div className="settings-preference-sections">
          {SECTIONS.map((section, index) => (
            <details className="settings-preference-section" key={section.title} open={index === 0}>
              <summary>
                <span>
                  <strong>{section.title}</strong>
                  <small>{section.description}</small>
                </span>
                <span className="settings-preference-badge">{ACTIVE_SECTIONS.has(section.title) ? "Active" : "Saved only"}</span>
              </summary>
              <div className="settings-preference-fields">
                {section.fields.map((field) => {
                  const value = preferences[field.key];
                  if (field.kind === "toggle") {
                    return (
                      <label className="settings-preference-toggle" key={field.key}>
                        <span>{field.label}</span>
                        <input
                          type="checkbox"
                          checked={Boolean(value)}
                          onChange={(event) => changeValue(field.key, event.target.checked)}
                        />
                      </label>
                    );
                  }
                  if (field.kind === "range") {
                    const numberValue = Number(value);
                    return (
                      <label className="settings-preference-control" key={field.key}>
                        <span>{field.label}<strong>{field.key === "interviewer_speaking_speed" ? `${numberValue.toFixed(2)}${field.suffix}` : `${numberValue}${field.suffix ?? ""}`}</strong></span>
                        <input
                          type="range"
                          min={field.min}
                          max={field.max}
                          step={field.step}
                          value={numberValue}
                          onChange={(event) => changeValue(field.key, Number(event.target.value))}
                        />
                      </label>
                    );
                  }
                  return (
                    <label className="settings-preference-control" key={field.key}>
                      <span>{field.label}</span>
                      <select
                        className="input input-pill settings-select"
                        value={String(value)}
                        onChange={(event) => {
                          const nextValue = typeof value === "number" ? Number(event.target.value) : event.target.value;
                          changeValue(field.key, nextValue);
                        }}
                      >
                        {field.options?.map((option) => (
                          <option key={String(option.value)} value={String(option.value)}>{option.label}</option>
                        ))}
                      </select>
                    </label>
                  );
                })}
              </div>
              {section.actions && (
                <div className="settings-preference-actions">
                  {section.actions.map((action) => (
                    <button className="btn btn-small" type="button" disabled key={action} title="Coming soon">
                      {action}<small>Coming soon</small>
                    </button>
                  ))}
                </div>
              )}
            </details>
          ))}
        </div>
      )}
      {!loading && (
        <div className="settings-preferences-footer">
          <span>Save your changes to keep them with your account.</span>
          <button className="btn btn-primary" type="button" disabled={saving} onClick={() => void save(preferences)}>
            {saving ? "Saving..." : "Save preferences"}
          </button>
        </div>
      )}
    </section>
  );
}