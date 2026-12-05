import { useCallback, useEffect, useState } from "react";
import { get, post } from "../api";
import WelcomeExperience from "./WelcomeExperience";

type Status = {
  completed: boolean;
  show_tour: boolean;
};

// The returning-user greeting shows once per browser session. Storage can be blocked, so each access is guarded.
const GREETED_KEY = "clarivox-greeted";

function alreadyGreeted(): boolean {
  try {
    return sessionStorage.getItem(GREETED_KEY) === "1";
  } catch {
    return true;
  }
}

function markGreeted() {
  try {
    sessionStorage.setItem(GREETED_KEY, "1");
  } catch {
    // storage blocked: the greeting may show again
  }
}

export default function OnboardingGate({
  onNavigate,
}: {
  onNavigate: (page: any) => void;
}) {
  const [mode, setMode] = useState<"tour" | "greeting" | null>(null);
  const [firstName, setFirstName] = useState("");

  const refreshStatus = useCallback(async () => {
    try {
      const [status, profile] = await Promise.all([
        get<Status>("/api/onboarding/status"),
        get<{ full_name: string }>("/api/profile/settings").catch(() => ({ full_name: "" })),
      ]);

      setFirstName((profile.full_name || "").trim().split(/\s+/)[0]);

      if (status.show_tour) {
        setMode("tour");
      } else if (!alreadyGreeted()) {
        markGreeted();
        setMode("greeting");
      }
    } catch (error) {
      console.error("Onboarding status error:", error);
    }
  }, []);

  useEffect(() => {
    refreshStatus();

    const replay = () => setMode("tour");
    window.addEventListener("clarivox:replay-onboarding", replay);

    return () => {
      window.removeEventListener("clarivox:replay-onboarding", replay);
    };
  }, [refreshStatus]);

  async function finishTour() {
    try {
      await post("/api/onboarding/complete", {});
      markGreeted();
      setMode("greeting");
    } catch (error) {
      console.error("Could not complete onboarding:", error);
    }
  }

  function closeGreeting() {
    setMode(null);
  }

  if (!mode) return null;

  return (
    <WelcomeExperience
      mode={mode}
      name={firstName}
      onClose={mode === "tour" ? finishTour : closeGreeting}
      onNavigate={onNavigate}
    />
  );
}