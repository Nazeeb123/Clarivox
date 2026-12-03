import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  ChevronDown,
  CreditCard,
  Crown,
  LifeBuoy,
  LogOut,
  Menu,
  Settings,
  Sparkles,
  UserRound,
  X,
} from "lucide-react";
import { get } from "../api";
import { Backdrop, Brand } from "./Shell";
import ChatBot from "./ChatBot";

type UnreadSummary = { total: number };

export type PageId =
  | "dashboard"
  | "session"
  | "report"
  | "questions"
  | "fundamentals"
  | "code"
  | "resume"
  | "jobs"
  | "plan"
  | "partners"
  | "profile"
  | "settings"
  | "premium"
  | "interview";

const NAV: { id: PageId; label: string }[] = [
  { id: "dashboard", label: "Dashboard" },
  { id: "questions", label: "Questions" },
  { id: "fundamentals", label: "Fundamentals" },
  { id: "interview", label: "Interview" },
  { id: "code", label: "Coding" },
  { id: "report", label: "Progress" },
  { id: "resume", label: "Resume" },
  { id: "jobs", label: "Jobs" },
  { id: "partners", label: "Partners" },
  { id: "settings", label: "Settings" },
];

export default function Layout({
  page,
  onNavigate,
  onLogout,
  chatOpen,
  onToggleChat,
  avatarData,
  avatarError,
  children,
}: {
  page: PageId;
  onNavigate: (p: PageId) => void;
  onLogout: () => void;
  chatOpen: boolean;
  onToggleChat: () => void;
  avatarData: string;
  avatarError: string;
  children: ReactNode;
}) {
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [unreadPartnerMessages, setUnreadPartnerMessages] = useState(0);
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const profileTriggerRef = useRef<HTMLButtonElement>(null);
  const mobileMenuRef = useRef<HTMLDivElement>(null);
  const mobileToggleRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let active = true;
    let warnedAboutUnreadFailure = false;
    async function refreshUnread() {
      try {
        const result = await get<UnreadSummary>("/api/partners/unread");
        if (active) {
          setUnreadPartnerMessages(result.total);
          warnedAboutUnreadFailure = false;
        }
      } catch (error) {
        if (active && !warnedAboutUnreadFailure) {
          console.error("Could not refresh partner message notifications.", error);
          warnedAboutUnreadFailure = true;
        }
      }
    }

    refreshUnread();
    const interval = window.setInterval(refreshUnread, 15000);
    const refreshOnFocus = () => refreshUnread();
    const refreshOnRead = () => refreshUnread();
    window.addEventListener("focus", refreshOnFocus);
    window.addEventListener("clarivox:partners-unread-refresh", refreshOnRead);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener("focus", refreshOnFocus);
      window.removeEventListener("clarivox:partners-unread-refresh", refreshOnRead);
    };
  }, []);

  useEffect(() => {
    if (!profileMenuOpen && !mobileMenuOpen) return;

    function closeOnOutsidePointer(event: PointerEvent) {
      if (!(event.target instanceof Node)) return;
      if (profileMenuOpen && !profileMenuRef.current?.contains(event.target)) {
        setProfileMenuOpen(false);
      }
      if (mobileMenuOpen && !mobileMenuRef.current?.contains(event.target)) {
        setMobileMenuOpen(false);
      }
    }

    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (profileMenuOpen) {
        setProfileMenuOpen(false);
        profileTriggerRef.current?.focus();
      }
      if (mobileMenuOpen) {
        setMobileMenuOpen(false);
        mobileToggleRef.current?.focus();
      }
    }

    document.addEventListener("pointerdown", closeOnOutsidePointer);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [profileMenuOpen, mobileMenuOpen]);

  useEffect(() => {
    setProfileMenuOpen(false);
    setMobileMenuOpen(false);
  }, [page]);

  function navigateTo(destination: PageId) {
    setProfileMenuOpen(false);
    setMobileMenuOpen(false);
    onNavigate(destination);
  }

  function openHelp() {
    setProfileMenuOpen(false);
    setMobileMenuOpen(false);
    if (!chatOpen) onToggleChat();
  }

  return (
    <div className="screen">
      <Backdrop />

      <header className="topbar">
        <div className="topbar-brand">
          <Brand size={44} />
        </div>

        <nav className="pill-nav" aria-label="Main navigation">
          {NAV.map((item) => (
            <button
              key={item.id}
              type="button"
              className={page === item.id ? "on" : ""}
              aria-current={page === item.id ? "page" : undefined}
              onClick={() => navigateTo(item.id)}
            >
              {item.label}
              {item.id === "partners" && unreadPartnerMessages > 0 && (
                <span className="navigation-unread-badge" aria-label={`${unreadPartnerMessages} unread messages`}>
                  {unreadPartnerMessages > 99 ? "99+" : unreadPartnerMessages}
                </span>
              )}
            </button>
          ))}
        </nav>

        <div className="top-actions">
          <button
            className="top-action-button ask-ai-button"
            type="button"
            onClick={onToggleChat}
            aria-expanded={chatOpen}
          >
            <Sparkles size={16} aria-hidden="true" />
            <span>Ask AI</span>
          </button>
          <button
            className={`top-action-button premium-button ${page === "premium" ? "on" : ""}`}
            type="button"
            onClick={() => navigateTo("premium")}
            aria-current={page === "premium" ? "page" : undefined}
          >
            <Crown size={15} aria-hidden="true" />
            <span>Premium</span>
          </button>

          <div className="profile-menu-wrap" ref={profileMenuRef}>
            <button
              ref={profileTriggerRef}
              type="button"
              className="profile-menu-trigger"
              onClick={() => {
                setMobileMenuOpen(false);
                setProfileMenuOpen((open) => !open);
              }}
              aria-label="Open profile menu"
              aria-expanded={profileMenuOpen}
              aria-controls="profile-dropdown"
              title={avatarError ? `Profile photo unavailable: ${avatarError}` : "Profile menu"}
            >
              <span className={`avatar-trigger ${page === "profile" || profileMenuOpen ? "on" : ""}`} aria-hidden="true">
                {avatarData ? (
                  <img src={avatarData} alt="" />
                ) : (
                  <svg viewBox="0 0 24 24" focusable="false">
                    <circle cx="12" cy="8" r="3.5" />
                    <path d="M5.5 20c.5-3.5 2.8-5.3 6.5-5.3s6 1.8 6.5 5.3" />
                  </svg>
                )}
                <span className="avatar-status" />
              </span>
              <ChevronDown className="profile-menu-chevron" size={14} aria-hidden="true" />
            </button>

            {profileMenuOpen && (
              <div className="profile-dropdown" id="profile-dropdown" aria-label="Profile actions">
                <span className="profile-dropdown-heading">YOUR ACCOUNT</span>
                <button type="button" className="profile-dropdown-item" onClick={() => navigateTo("profile")}>
                  <UserRound size={16} aria-hidden="true" />
                  <span>My Profile</span>
                </button>
                <button type="button" className="profile-dropdown-item" onClick={() => navigateTo("settings")}>
                  <Settings size={16} aria-hidden="true" />
                  <span>Account Settings</span>
                </button>
                <button type="button" className="profile-dropdown-item" onClick={() => navigateTo("premium")}>
                  <CreditCard size={16} aria-hidden="true" />
                  <span>Subscription</span>
                </button>
                <button type="button" className="profile-dropdown-item" onClick={openHelp}>
                  <LifeBuoy size={16} aria-hidden="true" />
                  <span>Help &amp; Support</span>
                </button>
                <div className="profile-dropdown-divider" />
                <button type="button" className="profile-dropdown-item profile-dropdown-logout" onClick={onLogout}>
                  <LogOut size={16} aria-hidden="true" />
                  <span>Logout</span>
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="mobile-nav-shell" ref={mobileMenuRef}>
          <button
            ref={mobileToggleRef}
            className="mobile-menu-toggle"
            type="button"
            onClick={() => {
              setProfileMenuOpen(false);
              setMobileMenuOpen((open) => !open);
            }}
            aria-label={mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-navigation"
          >
            {mobileMenuOpen ? <X size={19} aria-hidden="true" /> : <Menu size={19} aria-hidden="true" />}
          </button>
          <div className={`mobile-nav-overlay ${mobileMenuOpen ? "open" : ""}`} aria-hidden={!mobileMenuOpen}>
            <button
              className="mobile-nav-scrim"
              type="button"
              tabIndex={mobileMenuOpen ? 0 : -1}
              aria-label="Close navigation menu"
              onClick={() => setMobileMenuOpen(false)}
            />
            <nav className="mobile-nav-panel" id="mobile-navigation" aria-label="Mobile navigation">
              <div className="mobile-nav-heading">
                <Brand size={30} />
                <button
                  type="button"
                  className="mobile-nav-close"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    mobileToggleRef.current?.focus();
                  }}
                  aria-label="Close navigation menu"
                >
                  <X size={18} aria-hidden="true" />
                </button>
              </div>
              {NAV.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`mobile-nav-link ${page === item.id ? "on" : ""}`}
                  aria-current={page === item.id ? "page" : undefined}
                  onClick={() => navigateTo(item.id)}
                >
                  {item.label}
                  {item.id === "partners" && unreadPartnerMessages > 0 && (
                    <span className="navigation-unread-badge" aria-label={`${unreadPartnerMessages} unread messages`}>
                      {unreadPartnerMessages > 99 ? "99+" : unreadPartnerMessages}
                    </span>
                  )}
                </button>
              ))}
              <div className="mobile-nav-divider" />
              <button
                type="button"
                className={`mobile-nav-link mobile-nav-subscription ${page === "premium" ? "on" : ""}`}
                aria-current={page === "premium" ? "page" : undefined}
                onClick={() => navigateTo("premium")}
              >
                <Crown size={16} aria-hidden="true" />
                <span>Subscription</span>
              </button>
            </nav>
          </div>
        </div>
      </header>

      <div className="app-body">
        <main className="content">{children}</main>

        <ChatBot open={chatOpen} onToggle={onToggleChat} />
      </div>
    </div>
  );
}
