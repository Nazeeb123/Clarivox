import { useEffect, useRef, useState } from "react";
import type { CSSProperties, FormEvent } from "react";
import { errorMessage, post, setToken } from "../api";
import { Backdrop, Brand, Logo } from "../components/Shell";
import "../home.css";

const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined;
const WAVE = [14, 28, 20, 34, 18, 30, 12, 26, 16, 32, 22, 10];
const NET_NODES: [number, number][] = [
  [60, 150], [300, 80], [520, 200], [180, 340], [430, 380],
  [680, 320], [120, 560], [360, 600], [620, 560], [760, 120],
];
const NET_EDGES: [number, number][] = [
  [0, 1], [1, 2], [0, 3], [3, 4], [2, 4], [4, 5], [1, 9],
  [9, 5], [3, 6], [6, 7], [7, 4], [7, 8], [8, 5], [2, 9],
];

type Mode = "login" | "signup" | "forgot" | "reset";

declare global {
  interface Window {
    google?: any;
  }
}

function GoogleIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.6-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.5z" />
    </svg>
  );
}

function EyeIcon({ off }: { off: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
      <circle cx="12" cy="12" r="3" />
      {off && <line x1="2" y1="2" x2="22" y2="22" />}
    </svg>
  );
}

function PasswordField({
  value,
  onChange,
  placeholder,
  shown,
  onToggle,
  required,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  shown: boolean;
  onToggle: () => void;
  required?: boolean;
}) {
  return (
    <div style={{ position: "relative" }}>
      <input
        className="input"
        type={shown ? "text" : "password"}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        minLength={8}
        required={required}
        style={{ paddingRight: 48 }}
      />
      <button
        type="button"
        onClick={onToggle}
        aria-label={shown ? "Hide password" : "Show password"}
        title={shown ? "Hide password" : "Show password"}
        style={{
          position: "absolute", right: 8, top: "50%", transform: "translateY(-50%)",
          background: "none", border: 0, color: "var(--muted)", cursor: "pointer", padding: 6,
          display: "flex",
        }}
      >
        <EyeIcon off={shown} />
      </button>
    </div>
  );
}

function RoboCatFallback() {
  return (
    <svg viewBox="0 0 200 200" width="100%" aria-hidden="true">
      <rect width="200" height="200" fill="#050608" />
      <polygon points="62,70 74,30 96,60" fill="#e5e7eb" />
      <polygon points="138,70 126,30 104,60" fill="#e5e7eb" />
      <ellipse cx="100" cy="92" rx="48" ry="42" fill="#f4f4f5" stroke="#7dd3fc" strokeWidth="2" />
      <circle cx="82" cy="88" r="8" fill="#7dd3fc" />
      <circle cx="118" cy="88" r="8" fill="#7dd3fc" />
      <path d="M96 104 L104 104 L100 110 Z" fill="#f87171" />
      <rect x="62" y="132" width="76" height="48" rx="14" fill="#e5e7eb" stroke="#7dd3fc" strokeWidth="2" />
      <rect x="88" y="142" width="24" height="10" rx="4" fill="#0e7490" />
      <text x="100" y="196" textAnchor="middle" fontSize="11" fill="#7dd3fc" letterSpacing="2">ROBOCAT</text>
    </svg>
  );
}

function NetworkLines() {
  return (
    <svg className="net-lines" viewBox="0 0 800 700" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {NET_EDGES.map(([a, b], i) => (
        <line
          key={i}
          x1={NET_NODES[a][0]}
          y1={NET_NODES[a][1]}
          x2={NET_NODES[b][0]}
          y2={NET_NODES[b][1]}
          stroke="var(--sky)"
          strokeOpacity="0.22"
          strokeWidth="1"
        />
      ))}
      {NET_NODES.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={i % 3 === 0 ? 4 : 2.5} fill="var(--sky)" fillOpacity="0.6" />
      ))}
    </svg>
  );
}

export default function Login({ onLoggedIn }: { onLoggedIn: () => void }) {
  const [resetToken, setResetToken] = useState(
    () => new URLSearchParams(window.location.search).get("reset") ?? "",
  );
  const [mode, setMode] = useState<Mode>(resetToken ? "reset" : "login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [catOk, setCatOk] = useState(true);
  const tokenClient = useRef<any>(null);

  // Opens Google's account picker. Our own button is used, so the Google frame never shows.
  function signInWithGoogle() {
    setError("");
    if (!tokenClient.current) {
      setError("Google sign-in is still loading. Try again in a moment.");
      return;
    }
    tokenClient.current.requestAccessToken({ prompt: "select_account" });
  }

  async function handleGoogleToken(response: { access_token?: string; error?: string }) {
    if (!response.access_token) {
      if (response.error && response.error !== "access_denied") {
        setError("Google sign-in failed. Please try again.");
      }
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await post<{ access_token: string }>("/api/auth/google", {
        access_token: response.access_token,
      });
      setToken(res.access_token);
      onLoggedIn();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  // Loads Google's script once, then prepares the token client that our button uses.
  useEffect(() => {
    if (!GOOGLE_CLIENT_ID) return;

    const init = () => {
      if (!window.google?.accounts?.oauth2) return;
      tokenClient.current = window.google.accounts.oauth2.initTokenClient({
        client_id: GOOGLE_CLIENT_ID,
        scope: "openid email profile",
        callback: handleGoogleToken,
      });
    };

    if (window.google?.accounts?.oauth2) {
      init();
      return;
    }
    const existing = document.getElementById("google-gsi");
    if (existing) {
      existing.addEventListener("load", init);
      return;
    }
    const script = document.createElement("script");
    script.id = "google-gsi";
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onload = init;
    document.head.appendChild(script);
  }, []);

  function switchMode(next: Mode) {
    setMode(next);
    setError("");
    setNotice("");
    setConfirm("");
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setNotice("");

    if (mode === "signup" || mode === "reset") {
      if (password !== confirm) {
        setError("Passwords don't match.");
        return;
      }
    }

    setBusy(true);
    try {
      if (mode === "forgot") {
        const res = await post<{ message: string }>("/api/auth/forgot", { email });
        setNotice(res.message);
      } else if (mode === "reset") {
        const res = await post<{ message: string }>("/api/auth/reset", { token: resetToken, password });
        window.history.replaceState({}, "", "/");
        setResetToken("");
        setPassword("");
        setConfirm("");
        setMode("login");
        setNotice(res.message);
      } else {
        if (mode === "signup") {
          await post("/api/auth/signup", { email, password });
        }
        const res = await post<{ access_token: string }>("/api/auth/login", { email, password });
        setToken(res.access_token);
        onLoggedIn();
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const passwordsMatch = confirm.length > 0 && confirm === password;
  const passwordsDiffer = confirm.length > 0 && confirm !== password;
  const isTabMode = mode === "login" || mode === "signup";

  const headings: Record<Mode, { title: string; sub: string }> = {
    login: { title: "Welcome back", sub: "Log in to continue your practice." },
    signup: { title: "Create your account", sub: "Free to start. Takes under a minute." },
    forgot: { title: "Reset your password", sub: "Enter your email and we'll send you a reset link." },
    reset: { title: "Choose a new password", sub: "Pick a new password for your account." },
  };

  const tabStyle = (on: boolean): CSSProperties => ({
    flex: 1,
    height: 40,
    borderRadius: 999,
    border: 0,
    cursor: "pointer",
    font: "inherit",
    fontSize: 14,
    fontWeight: 600,
    background: on ? "var(--fg)" : "transparent",
    color: on ? "var(--bg)" : "var(--muted)",
  });

  return (
    <div className="login-page">
      <Backdrop />

      <section className="login-hero">
        <NetworkLines />

        <Brand size={36} />

        <h1 className="login-title">Practice the question you’re afraid of.</h1>
        <p className="login-sub">
          Clarivox: clarity in every answer. Upload your resume and a job description, get questions,
          feedback, and the follow-ups a real interviewer would ask.
        </p>

        <div className="float float-q">
          <div className="label">Question 4 of 8</div>
          <div className="h" style={{ fontSize: 17, margin: "8px 0 14px", lineHeight: 1.35 }}>
            What was the first bottleneck you fixed, and how did you know the fix worked?
          </div>
          <div className="wave">
            {WAVE.map((h, i) => (
              <span key={i} style={{ height: h }} />
            ))}
          </div>
          <div className="muted" style={{ fontSize: 12 }}>Voice answer, 02:14</div>
        </div>

        <div className="float float-ready">
          <div className="ring-wrap" style={{ width: 72, height: 72 }}>
            <svg viewBox="0 0 120 120" aria-hidden="true">
              <circle cx="60" cy="60" r="52" fill="none" stroke="var(--track)" strokeWidth="10" />
              <circle
                cx="60"
                cy="60"
                r="52"
                fill="none"
                stroke="var(--sky)"
                strokeWidth="10"
                strokeLinecap="round"
                strokeDasharray={2 * Math.PI * 52}
                strokeDashoffset={2 * Math.PI * 52 * 0.25}
              />
            </svg>
          </div>
          <div>
            <div className="label">Readiness</div>
            <div className="h" style={{ fontSize: 30 }}>75%</div>
            <div style={{ fontSize: 12, color: "var(--sky)" }}>6 of 9 claims defended</div>
          </div>
        </div>

        <div className="float float-counter">
          <div className="label" style={{ color: "var(--bad)" }}>Counter-interviewer</div>
          <div className="quote" style={{ fontSize: 16, marginTop: 8 }}>
            "You said 500 users. What did the numbers look like at 5,000?"
          </div>
        </div>

        <div className="float" style={{ right: 0, top: 330, width: "min(280px, 100%)", transform: "rotate(1.5deg)" }}>
          <div className="label">Today's plan</div>
          {["Linked lists: reverse a list", "Two-sum variant, explain complexity", "Mock: Razorpay backend, 15 min"].map((t, i) => (
            <div key={t} className="row" style={{ marginTop: 10, fontSize: 13 }}>
              <span className={`check ${i === 0 ? "done" : ""}`} />
              <span style={{ textDecoration: i === 0 ? "line-through" : "none", color: i === 0 ? "var(--faint)" : undefined }}>
                {t}
              </span>
            </div>
          ))}
        </div>

        <div className="float float-cat">
          {catOk ? (
            <img src="/robocat.png" alt="RoboCat" onError={() => setCatOk(false)} />
          ) : (
            <RoboCatFallback />
          )}
        </div>
      </section>

      <section className="login-card">
        <Brand size={44} />
        <h2 className="h" style={{ margin: "14px 0 0", fontSize: 34 }}>{headings[mode].title}</h2>
        <div className="muted" style={{ fontSize: 14 }}>{headings[mode].sub}</div>

        {isTabMode && (
          <div
            role="tablist"
            style={{
              display: "flex", gap: 4, padding: 4, marginTop: 14,
              border: "1px solid var(--line)", borderRadius: 999, background: "rgba(255,255,255,0.03)",
            }}
          >
            <button role="tab" aria-selected={mode === "login"} style={tabStyle(mode === "login")} onClick={() => switchMode("login")}>
              Log in
            </button>
            <button role="tab" aria-selected={mode === "signup"} style={tabStyle(mode === "signup")} onClick={() => switchMode("signup")}>
              Register
            </button>
          </div>
        )}

        {notice && <div className="notice" style={{ marginTop: 14 }}>{notice}</div>}

        {isTabMode && (
          <>
            <div style={{ marginTop: 16 }}>
              {GOOGLE_CLIENT_ID ? (
                <button
                  type="button"
                  className="btn btn-block"
                  onClick={signInWithGoogle}
                  disabled={busy}
                  style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 12, height: 44 }}
                >
                  <GoogleIcon />
                  Continue with Google
                </button>
              ) : (
                <button
                  className="google-fallback"
                  style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 12 }}
                  onClick={() => setError("Google login isn’t set up yet. Add VITE_GOOGLE_CLIENT_ID to frontend/.env.")}
                >
                  <GoogleIcon />
                  Continue with Google
                </button>
              )}
            </div>
            <div className="or-line">or with email</div>
          </>
        )}

        <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: isTabMode ? 0 : 18 }}>
          {(mode === "login" || mode === "signup" || mode === "forgot") && (
            <>
              <label className="form-label">Email</label>
              <input
                className="input"
                type="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </>
          )}

          {(mode === "login" || mode === "signup" || mode === "reset") && (
            <>
              <label className="form-label">{mode === "reset" ? "New password" : "Password"}</label>
              <PasswordField
                value={password}
                onChange={setPassword}
                placeholder="At least 8 characters"
                shown={showPassword}
                onToggle={() => setShowPassword((s) => !s)}
                required
              />
            </>
          )}

          {mode === "login" && (
            <div style={{ textAlign: "right", marginTop: -4 }}>
              <button type="button" className="link-btn" style={{ fontSize: 13 }} onClick={() => switchMode("forgot")}>
                Forgot password?
              </button>
            </div>
          )}

          {(mode === "signup" || mode === "reset") && (
            <>
              <label className="form-label">Confirm password</label>
              <PasswordField
                value={confirm}
                onChange={setConfirm}
                placeholder="Type it again"
                shown={showConfirm}
                onToggle={() => setShowConfirm((s) => !s)}
                required
              />
              {passwordsMatch && <div style={{ fontSize: 12, color: "var(--sky)" }}>Passwords match</div>}
              {passwordsDiffer && <div style={{ fontSize: 12, color: "var(--coral)" }}>Passwords don’t match yet</div>}
            </>
          )}

          {error && <div className="error" style={{ marginTop: 6 }}>{error}</div>}

          <button className="btn btn-primary btn-block" type="submit" disabled={busy} style={{ marginTop: 10 }}>
            {busy
              ? "Please wait..."
              : mode === "login"
                ? "Log in"
                : mode === "signup"
                  ? "Create account"
                  : mode === "forgot"
                    ? "Send reset link"
                    : "Save new password"}
          </button>
        </form>

        {(mode === "forgot" || mode === "reset") && (
          <button className="link-btn" style={{ marginTop: 14, textAlign: "center" }} onClick={() => switchMode("login")}>
            Back to log in
          </button>
        )}

        <p className="muted" style={{ fontSize: 12, textAlign: "center", marginTop: 14 }}>
          Your resume and answers stay in your account.
        </p>
      </section>
    </div>
  );
}