import { useEffect, useRef, useState } from "react";
import { errorMessage, get, getToken, patch, setToken } from "./api";
import Layout from "./components/Layout";
import type { PageId } from "./components/Layout";
import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import Session from "./pages/Session";
import Report from "./pages/Report";
import Questions from "./pages/Questions";
import Fundamentals from "./pages/Fundamentals";
import Code from "./pages/Code";
import Resume from "./pages/Resume";
import Jobs from "./pages/Jobs";
import Plan from "./pages/Plan";
import Partners from "./pages/Partners";
import Profile from "./pages/Profile";
import Settings from "./pages/Settings";
import Premium from "./pages/Premium";
import Interview, { type InterviewMode } from "./pages/Interview";
import { applyAccessibility, clearPreferences, loadPreferences } from "./preferences";
import Welcome, { hasGreeted, hasSeenWelcome, markGreeted, markWelcomeSeen, type WelcomeMode } from "./components/Welcome";

// Pages a user can choose as their default start page (see Settings > Advanced).
const START_PAGES: Record<string, PageId> = {
  dashboard: "dashboard",
  questions: "questions",
  fundamentals: "fundamentals",
  coding: "code",
  progress: "report",
};

export default function App() {
  const [loggedIn, setLoggedIn] = useState(() => !!getToken());
  const [page, setPage] = useState<PageId>("dashboard");
  const [progressTab, setProgressTab] = useState<"overview" | "weekly" | "monthly">("overview");
  const [topic, setTopic] = useState("OS");
  const [fundamentalsSection, setFundamentalsSection] = useState("dbms");
  const [chatOpen, setChatOpen] = useState(false);
  const [avatarData, setAvatarData] = useState("");
  const [avatarError, setAvatarError] = useState("");
  const startPageApplied = useRef(false);
  const [welcome, setWelcome] = useState<WelcomeMode | null>(null);
  // null = not loaded yet, "" = signed in without a name stored.
  const [userName, setUserName] = useState<string | null>(null);
  const [interviewStart, setInterviewStart] = useState<{ mode: InterviewMode; topics: string[]; key: number }>({
    mode: "text",
    topics: [],
    key: 0,
  });

  useEffect(() => {
    if (!loggedIn) {
      setAvatarData("");
      setAvatarError("");
      return;
    }
    get<{ avatar_data: string }>("/api/profile/settings")
      .then(({ avatar_data }) => {
        setAvatarData(avatar_data);
        setAvatarError("");
      })
      .catch((err) => setAvatarError(errorMessage(err)));
  }, [loggedIn]);

  // Applies the saved accessibility settings, and opens the default start page once per app load.
  useEffect(() => {
    if (!loggedIn) {
      clearPreferences();
      return;
    }
    loadPreferences()
      .then((prefs) => {
        applyAccessibility(prefs);
        if (startPageApplied.current) return;
        startPageApplied.current = true;
        const start = String(prefs.default_dashboard_page ?? "dashboard");
        if (start === "interview") {
          const mode = prefs.default_interview_mode === "voice"
            ? "voice"
            : prefs.default_interview_mode === "video"
              ? "face"
              : "text";
          setInterviewStart({ mode, topics: [], key: Date.now() });
          setPage("interview");
        } else if (start in START_PAGES) {
          setPage(START_PAGES[start]);
        }
      })
      .catch(() => {});
  }, [loggedIn]);

  // Welcome popup for a new browser, or a time-of-day greeting once per browser session for returning users.
  useEffect(() => {
    if (!loggedIn) {
      setWelcome(null);
      setUserName(null);
      return;
    }
    get<{ name: string | null }>("/api/profile/name")
      .then(({ name }) => {
        setUserName(name ?? "");
        if (!hasSeenWelcome()) {
          markGreeted();
          setWelcome("new");
        } else if (!hasGreeted()) {
          markGreeted();
          setWelcome("returning");
        }
      })
      .catch(() => {});
  }, [loggedIn]);

  if (!loggedIn) {
    return <Login onLoggedIn={() => setLoggedIn(true)} />;
  }

  const practiseFundamentals = (section: string) => {
    setFundamentalsSection(section);
    setPage("fundamentals");
  };

  const practise = (t: string) => {
    const normalized = t.trim().toLowerCase();
    const sectionByTopic: Record<string, string> = {
      dbms: "dbms",
      os: "os",
      "operating systems": "os",
      cn: "cn",
      "computer networks": "cn",
      oop: "oop",
      "object-oriented programming": "oop",
      "system design": "system-design",
      "system-design": "system-design",
    };
    const section = sectionByTopic[normalized];
    if (section) {
      practiseFundamentals(section);
      return;
    }
    setTopic(t);
    setPage("session");
  };

  // Dashboard cards open the interview page already set to that type (and topic, if chosen).
  const openInterview = (mode: InterviewMode, topics: string[] = []) => {
    setInterviewStart({ mode, topics, key: Date.now() });
    setPage("interview");
  };
  const openProgress = (tab: "overview" | "weekly" | "monthly") => {
    setProgressTab(tab);
    setPage("report");
  };

  const logout = () => {
    setToken(null);
    setLoggedIn(false);
    setPage("dashboard");
  };

  let content;
  switch (page) {
    case "dashboard":
      content = (
        <Dashboard
          onPractise={practise}
          onPractiseFundamentals={practiseFundamentals}
          onNavigate={setPage}
          onOpenProgress={openProgress}
          onInterview={openInterview}
        />
      );
      break;
    case "session":
      content = <Session key={topic} topic={topic} onExit={() => setPage("dashboard")} />;
      break;
    case "report":
      content = <Report key={progressTab} initialTab={progressTab} onPractise={practise} onNavigate={setPage} />;
      break;
    case "questions":
      content = <Questions />;
      break;
    case "fundamentals":
      content = <Fundamentals initialSection={fundamentalsSection} />;
      break;
    case "code":
      content = <Code />;
      break;
    case "resume":
      content = <Resume />;
      break;
    case "jobs":
      content = <Jobs />;
      break;
    case "plan":
      content = <Plan />;
      break;
    case "partners":
      content = <Partners />;
      break;
    case "profile":
      content = <Profile onLogout={logout} onOpenSettings={() => setPage("settings")} />;
      break;
    case "settings":
      content = <Settings onLogout={logout} onAvatarChange={(avatar: string) => {
        setAvatarData(avatar);
        setAvatarError("");
      }} />;
      break;
    case "premium":
      content = <Premium />;
      break;
    case "interview":
      content = (
        <Interview
          key={interviewStart.key}
          initialMode={interviewStart.mode}
          initialTopics={interviewStart.topics}
        />
      );
      break;
  }

  const closeWelcome = () => {
    if (welcome === "new") markWelcomeSeen();
    setWelcome(null);
  };

  const saveName = async (name: string) => {
    const saved = await patch<{ name: string | null }>("/api/profile/name", { name });
    setUserName(saved.name ?? "");
  };

  return (
    <>
    {welcome && (
      <Welcome
        mode={welcome}
        needsName={welcome === "new" && userName === ""}
        onSaveName={saveName}
        onClose={closeWelcome}
        onOpenPlan={() => {
          closeWelcome();
          setPage("plan");
        }}
      />
    )}
    <Layout
      page={page}
      onNavigate={(destination) => {
        if (destination === "report") setProgressTab("overview");
        setPage(destination);
      }}
      onLogout={logout}
      chatOpen={chatOpen}
      onToggleChat={() => setChatOpen((open) => !open)}
      avatarData={avatarData}
      avatarError={avatarError}
    >
      {content}
    </Layout>
    </>
  );
}