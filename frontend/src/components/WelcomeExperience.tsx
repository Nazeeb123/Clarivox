import { useEffect, useState } from "react";
import type { PageId } from "./Layout";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Code2,
  FileText,
  BriefcaseBusiness,
  ChartNoAxesCombined,
  BookOpen,
  MessageSquare,
  Settings,
  Sparkles,
  X,
} from "lucide-react";
import "./WelcomeExperience.css";

type Props = {
  mode: "tour" | "greeting";
  onClose: () => void;
  onNavigate: (page: PageId) => void;
  name?: string;
};

const steps: {
  title: string;
  description: string;
  detail: string;
  icon: typeof Sparkles;
  page: PageId;
}[] = [
  {
    title: "Your personal dashboard",
    description: "Your interview preparation starts here.",
    detail: "Track your activity, see your progress and access your daily preparation.",
    icon: Sparkles,
    page: "dashboard",
  },
  {
    title: "Questions & Fundamentals",
    description: "Build strong technical foundations.",
    detail: "Practise interview questions and strengthen DBMS, OS, OOP and Computer Networks.",
    icon: BookOpen,
    page: "questions",
  },
  {
    title: "AI Interview Practice",
    description: "Prepare like you're in a real interview.",
    detail: "Practise with different interview modes and improve how you communicate answers.",
    icon: MessageSquare,
    page: "interview",
  },
  {
    title: "Coding Practice",
    description: "Improve your problem-solving skills.",
    detail: "Work on coding questions and build consistency with regular practice.",
    icon: Code2,
    page: "code",
  },
  {
    title: "Progress Reports",
    description: "Understand how you're improving.",
    detail: "Review your preparation history and identify areas that need more attention.",
    icon: ChartNoAxesCombined,
    page: "report",
  },
  {
    title: "Resume Lab",
    description: "Make your resume stronger.",
    detail: "Build and improve your resume for the roles you want.",
    icon: FileText,
    page: "resume",
  },
  {
    title: "Job Tracker",
    description: "Keep your applications organised.",
    detail: "Track opportunities and manage your job application pipeline.",
    icon: BriefcaseBusiness,
    page: "jobs",
  },
  {
    title: "Partners",
    description: "Prepare together.",
    detail: "Connect with other learners and collaborate on interview preparation.",
    icon: MessageSquare,
    page: "partners",
  },
  {
    title: "Make Clarivox yours",
    description: "Customise your workspace.",
    detail: "Visit Settings to adjust your preferences and account details.",
    icon: Settings,
    page: "settings",
  },
];

export default function WelcomeExperience({
  mode,
  onClose,
  onNavigate,
  name = "",
}: Props) {
  const [index, setIndex] = useState(0);

  useEffect(() => {
    setIndex(0);
  }, [mode]);

  if (mode === "greeting") {
    const hour = new Date().getHours();

    const greeting =
      hour < 12 ? "Good morning" :
      hour < 17 ? "Good afternoon" :
      "Good evening";

    return (
      <div className="welcome-overlay">
        <section className="welcome-card greeting-card">
          <button className="welcome-close" onClick={onClose} aria-label="Close">
            <X size={19} />
          </button>

          <div className="welcome-logo"><Sparkles size={25} /></div>
          <span className="welcome-eyebrow">YOUR CLARIVOX WORKSPACE</span>
          <h1>{greeting}{name ? `, ${name}` : ""}!</h1>
          <p>
            You're back. Let's complete today's tasks. A few focused minutes
            keep your streak and your plan moving.
          </p>

          <button className="welcome-primary" onClick={onClose}>
            Continue to workspace <ArrowRight size={17} />
          </button>
        </section>
      </div>
    );
  }

  const step = steps[index];
  const Icon = step.icon;
  const last = index === steps.length - 1;

  function visitPage() {
    onNavigate(step.page);
    onClose();
  }

  return (
    <div className="welcome-overlay">
      <section className="welcome-card">
        <button className="welcome-close" onClick={onClose} aria-label="Skip tour">
          <X size={19} />
        </button>

        <div className="welcome-topline">
          <span className="welcome-eyebrow">WELCOME TO CLARIVOX</span>
          <span className="welcome-count">{index + 1} / {steps.length}</span>
        </div>

        <div className="welcome-progress">
          {steps.map((_, i) => (
            <span key={i} className={i <= index ? "active" : ""} />
          ))}
        </div>

        <div className="welcome-icon"><Icon size={30} /></div>

        <h1>{step.title}</h1>
        <h2>{step.description}</h2>
        <p>{step.detail}</p>

        <button className="welcome-visit" onClick={visitPage}>
          Explore this section <ArrowRight size={16} />
        </button>

        <div className="welcome-footer">
          <button
            className="welcome-secondary"
            onClick={() => setIndex((i) => Math.max(0, i - 1))}
            disabled={index === 0}
          >
            <ArrowLeft size={16} /> Back
          </button>

          <button
            className="welcome-primary"
            onClick={() => last ? onClose() : setIndex((i) => i + 1)}
          >
            {last ? <><Check size={17} /> Finish tour</> : <>Next <ArrowRight size={17} /></>}
          </button>
        </div>

        <button className="welcome-skip" onClick={onClose}>
          Skip introduction
        </button>
      </section>
    </div>
  );
}