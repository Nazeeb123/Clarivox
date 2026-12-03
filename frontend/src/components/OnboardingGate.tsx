import { useCallback, useEffect, useState } from "react";
import { get, post } from "../api";
import WelcomeExperience from "./WelcomeExperience";

type Status = {
  completed: boolean;
  show_tour: boolean;
};

export default function OnboardingGate({
  onNavigate,
}: {
  onNavigate: (page: any) => void;
}) {
  const [mode, setMode] = useState<"tour" | "greeting" | null>(null);

  const refreshStatus = useCallback(async () => {
    try {
      const status = await get<Status>("/api/onboarding/status");
      setMode(status.show_tour ? "tour" : null);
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
      onClose={mode === "tour" ? finishTour : closeGreeting}
      onNavigate={onNavigate}
    />
  );
}