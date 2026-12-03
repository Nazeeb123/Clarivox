import { useEffect, useState } from "react";
import { errorMessage, get } from "../api";
import "./premium.css";

type Account = {
  plan: string;
  daily_free_answers: number | null;
};

export default function Premium() {
  const [account, setAccount] = useState<Account | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    get<Account>("/api/account")
      .then(setAccount)
      .catch((err) => setError(errorMessage(err)));
  }, []);

  const isPremium = account?.plan.toLowerCase() === "premium";

  return (
    <div className="premium-page">
      {error && <div className="error">{error}</div>}
      {!account && !error && <div className="muted">Loading your plan...</div>}

      {account && (
        <>
          <header className="premium-hero">
            <div className="premium-hero-copy">
              <span className="premium-eyebrow">CLARIVOX MEMBERSHIP</span>
              <h1>Prepare with confidence.</h1>
              <p>Start building interview confidence for free. Premium is on its way.</p>
            </div>
            <div className="premium-hero-art" aria-hidden="true">
              <span />
              <img src="/robocat.png" alt="" />
            </div>
          </header>

          <div className="premium-plans">
            <section className={`premium-plan-card ${!isPremium ? "current" : ""}`}>
              <div className="premium-plan-top">
                <img className="premium-plan-image premium-free-image" src="/clarivox-logo.png" alt="" />
                <div className="premium-plan-heading">
                  <span className="premium-plan-eyebrow">FREE PLAN</span>
                  {!isPremium && <span className="premium-current-badge">Your current plan</span>}
                </div>
                <h2>Free</h2>
                <p className="premium-plan-description">Everything you need to get started with interview practice.</p>
                <div className="premium-plan-price">
                  <strong>₹0</strong>
                  <span>forever</span>
                </div>
                <button className="btn premium-free-button" type="button" disabled>
                  {!isPremium ? "You're on the Free plan" : "Free plan"}
                </button>
              </div>
              <div className="premium-plan-features">
                <h3>Included</h3>
                <ul>
                  <li>{account.daily_free_answers ?? "Unlimited"} scored answers per day</li>
                  <li>Mock interview practice</li>
                  <li>Coding and fundamentals practice</li>
                  <li>Progress tracking</li>
                </ul>
              </div>
            </section>

            <section className={`premium-plan-card premium-plan-featured ${isPremium ? "current" : ""}`}>
              <div className="premium-plan-top">
                <img className="premium-plan-image premium-pro-image" src="/robocat.png" alt="" />
                <div className="premium-plan-heading">
                  <span className="premium-plan-eyebrow">PREMIUM PLAN</span>
                  {isPremium && <span className="premium-current-badge">Your current plan</span>}
                </div>
                <h2>Premium</h2>
                <p className="premium-plan-description">More room to practice, grow, and get ready for your next opportunity.</p>
                <div className="premium-plan-price premium-price-soon">
                  <strong>Coming soon</strong>
                </div>
                <button className="btn btn-primary premium-upgrade-button" type="button" disabled>
                  Premium is coming soon
                </button>
              </div>
              <div className="premium-plan-features">
                <h3>Planned for Premium</h3>
                <ul>
                  <li>Higher practice limits</li>
                  <li>More personalized interview preparation</li>
                  <li>Additional progress insights</li>
                </ul>
                <p className="premium-plan-note">Premium features and subscription management are not active yet.</p>
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
