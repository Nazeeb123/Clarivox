import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, FormEvent, PointerEvent as ReactPointerEvent } from "react";
import { del as deleteRequest, errorMessage, get, patch, post } from "../api";
import { Heading } from "../components/Shell";
import ThemeSwitch from "../components/ThemeSwitch";
import SettingsPreferences from "./SettingsPreferences";
import "./settings.css";

type SettingsData = {
  email: string;
  full_name: string;
  phone: string;
  college: string;
  degree: string;
  graduation_year: string;
  career_status: "Student" | "Fresher" | "Experienced";
  avatar_data: string;
};

type SavingAction = "" | "settings" | "password" | "delete" | "onboarding";

type CropDragStart = {
  pointerX: number;
  pointerY: number;
  horizontal: number;
  vertical: number;
};

const EMPTY_SETTINGS: SettingsData = {
  email: "",
  full_name: "",
  phone: "",
  college: "",
  degree: "",
  graduation_year: "",
  career_status: "Student",
  avatar_data: "",
};

async function cropAvatar(
  source: string,
  horizontal: number,
  vertical: number,
  zoom: number
): Promise<string> {
  const image = new Image();

  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("Could not read the avatar image."));
    image.src = source;
  });

  const size = 512;
  const scale =
    Math.max(size / image.naturalWidth, size / image.naturalHeight) *
    (zoom / 100);

  const width = image.naturalWidth * scale;
  const height = image.naturalHeight * scale;

  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;

  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not prepare the avatar crop.");

  context.fillStyle = "#fff";
  context.fillRect(0, 0, size, size);

  context.drawImage(
    image,
    ((size - width) * horizontal) / 100,
    ((size - height) * vertical) / 100,
    width,
    height
  );

  const cropped = canvas.toDataURL("image/jpeg", 0.82);

  if (cropped.length > 700000) {
    throw new Error("Avatar crop is too large. Choose a smaller image.");
  }

  return cropped;
}

export default function Settings({
  onLogout,
  onAvatarChange,
}: {
  onLogout: () => void;
  onAvatarChange: (avatarData: string) => void;
}) {
  const [settings, setSettings] = useState<SettingsData>(EMPTY_SETTINGS);
  const [settingsLoaded, setSettingsLoaded] = useState(false);

  const [passwords, setPasswords] = useState({
    current: "",
    next: "",
    confirm: "",
  });

  const [crop, setCrop] = useState({
    horizontal: 50,
    vertical: 50,
    zoom: 100,
  });

  const [cropDragging, setCropDragging] = useState(false);
  const [showAvatarPreview, setShowAvatarPreview] = useState(false);

  const cropDragStart = useRef<CropDragStart | null>(null);
  const cropMoved = useRef(false);

  const [deletePassword, setDeletePassword] = useState("");
  const [deleteConfirmation, setDeleteConfirmation] = useState("");

  const [saving, setSaving] = useState<SavingAction>("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    get<SettingsData>("/api/profile/settings")
      .then(setSettings)
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setSettingsLoaded(true));
  }, []);

  async function saveSettings(event: FormEvent) {
    event.preventDefault();

    setSaving("settings");
    setError("");
    setNotice("");

    try {
      const avatarData = settings.avatar_data
        ? await cropAvatar(
            settings.avatar_data,
            crop.horizontal,
            crop.vertical,
            crop.zoom
          )
        : "";

      const saved = await patch<{ ok: boolean; email: string }>(
        "/api/profile/settings",
        {
          ...settings,
          avatar_data: avatarData,
        }
      );

      setSettings((current) => ({
        ...current,
        email: saved.email,
        avatar_data: avatarData,
      }));

      setCrop({ horizontal: 50, vertical: 50, zoom: 100 });
      onAvatarChange(avatarData);
      setNotice("Account settings saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : errorMessage(err));
    } finally {
      setSaving("");
    }
  }

  async function removeAvatar() {
    setSaving("settings");
    setError("");
    setNotice("");

    try {
      await deleteRequest("/api/profile/settings/avatar");

      setSettings((current) => ({
        ...current,
        avatar_data: "",
      }));

      setCrop({ horizontal: 50, vertical: 50, zoom: 100 });
      onAvatarChange("");
      setNotice("Profile photo removed.");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving("");
    }
  }

  async function changePassword(event: FormEvent) {
    event.preventDefault();

    if (passwords.next !== passwords.confirm) {
      setError("New password and confirmation do not match.");
      return;
    }

    setSaving("password");
    setError("");
    setNotice("");

    try {
      await patch("/api/profile/password", {
        current_password: passwords.current,
        new_password: passwords.next,
      });

      setPasswords({
        current: "",
        next: "",
        confirm: "",
      });

      setNotice("Password changed successfully.");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving("");
    }
  }

  async function removeAccount(event: FormEvent) {
    event.preventDefault();

    if (deleteConfirmation !== "DELETE") {
      setError('Type "DELETE" exactly to confirm account deletion.');
      return;
    }

    setSaving("delete");
    setError("");
    setNotice("");

    try {
      await deleteRequest("/api/profile/account", {
        current_password: deletePassword,
        confirmation: "DELETE",
      });

      onLogout();
    } catch (err) {
      setError(errorMessage(err));
      setSaving("");
    }
  }

  async function replayOnboarding() {
    setSaving("onboarding");
    setError("");
    setNotice("");

    try {
      await post("/api/onboarding/replay", {});

      setNotice("Welcome tour is ready! Opening it now.");

      window.dispatchEvent(
        new CustomEvent("clarivox:replay-onboarding")
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving("");
    }
  }

  function chooseAvatar(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];

    if (!file) return;

    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setError("Choose a PNG, JPEG, or WebP image.");
      event.target.value = "";
      return;
    }

    if (file.size > 512 * 1024) {
      setError("Avatar image must be smaller than 512 KB.");
      event.target.value = "";
      return;
    }

    const reader = new FileReader();

    reader.onload = () => {
      const avatarData = reader.result;

      if (typeof avatarData !== "string") {
        setError("Could not read the selected image.");
        return;
      }

      setSettings((current) => ({
        ...current,
        avatar_data: avatarData,
      }));

      setCrop({
        horizontal: 50,
        vertical: 50,
        zoom: 100,
      });

      setError("");
    };

    reader.onerror = () => setError("Could not read the selected image.");

    reader.readAsDataURL(file);
    event.target.value = "";
  }

  function startCropDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    if (!settings.avatar_data) return;

    event.currentTarget.setPointerCapture(event.pointerId);
    cropMoved.current = false;

    cropDragStart.current = {
      pointerX: event.clientX,
      pointerY: event.clientY,
      horizontal: crop.horizontal,
      vertical: crop.vertical,
    };

    setCropDragging(true);
  }

  function moveCrop(event: ReactPointerEvent<HTMLButtonElement>) {
    const start = cropDragStart.current;

    if (!start) return;

    const bounds = event.currentTarget.getBoundingClientRect();

    const deltaX = event.clientX - start.pointerX;
    const deltaY = event.clientY - start.pointerY;

    if (Math.abs(deltaX) > 3 || Math.abs(deltaY) > 3) {
      cropMoved.current = true;
    }

    const horizontal =
      start.horizontal - (deltaX / bounds.width) * 100;

    const vertical =
      start.vertical - (deltaY / bounds.height) * 100;

    setCrop((current) => ({
      ...current,
      horizontal: Math.min(100, Math.max(0, horizontal)),
      vertical: Math.min(100, Math.max(0, vertical)),
    }));
  }

  function stopCropDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    cropDragStart.current = null;
    setCropDragging(false);

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  function previewAvatar() {
    if (cropMoved.current) {
      cropMoved.current = false;
      return;
    }

    if (settings.avatar_data) {
      setShowAvatarPreview(true);
    }
  }

  useEffect(() => {
    if (!showAvatarPreview) return;

    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setShowAvatarPreview(false);
      }
    }

    window.addEventListener("keydown", closeOnEscape);

    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [showAvatarPreview]);

  const initials = settings.full_name.trim()
    ? settings.full_name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => part[0])
        .join("")
        .toUpperCase()
    : settings.email.slice(0, 1).toUpperCase() || "U";

  return (
    <div className="account-settings-page">
      <Heading label="ACCOUNT" title="Settings" />

      {error && <div className="error">{error}</div>}
      {notice && <div className="notice">{notice}</div>}

      {!settingsLoaded && !error && (
        <div className="muted">Loading your settings...</div>
      )}

      {settingsLoaded && !error && (
        <>
          <section className="settings-intro">
            <div className="settings-avatar" aria-hidden="true">
              {settings.avatar_data ? (
                <img
                  src={settings.avatar_data}
                  alt=""
                  style={{
                    objectPosition: `${crop.horizontal}% ${crop.vertical}%`,
                    transform: `scale(${crop.zoom / 100})`,
                    transformOrigin: `${crop.horizontal}% ${crop.vertical}%`,
                  }}
                />
              ) : (
                initials
              )}
            </div>

            <div>
              <span className="settings-eyebrow">YOUR ACCOUNT</span>
              <h2>Make it yours</h2>
              <p>
                Update your details, secure your account, and choose how the
                coach understands your career stage.
              </p>
            </div>

            <span className="settings-intro-orb" aria-hidden="true" />
          </section>

          <form className="settings-card" onSubmit={saveSettings}>
            <div className="settings-card-heading">
              <div>
                <span className="settings-eyebrow">PERSONAL DETAILS</span>
                <h2>Account information</h2>
              </div>

              <span className="settings-step">01</span>
            </div>

            <div className="settings-photo-row">
              <button
                type="button"
                className={`settings-avatar settings-avatar-crop ${
                  cropDragging ? "is-cropping" : ""
                }`}
                aria-label="Preview or drag to adjust your avatar"
                aria-describedby="avatar-crop-help"
                onClick={previewAvatar}
                onPointerDown={startCropDrag}
                onPointerMove={moveCrop}
                onPointerUp={stopCropDrag}
                onPointerCancel={stopCropDrag}
              >
                {settings.avatar_data ? (
                  <img
                    src={settings.avatar_data}
                    alt=""
                    style={{
                      objectPosition: `${crop.horizontal}% ${crop.vertical}%`,
                      transform: `scale(${crop.zoom / 100})`,
                      transformOrigin: `${crop.horizontal}% ${crop.vertical}%`,
                    }}
                  />
                ) : (
                  initials
                )}
              </button>

              <div className="settings-photo-copy">
                <strong>Profile photo / Avatar</strong>

                <p id="avatar-crop-help">
                  Click to view larger, drag to reposition, or use the
                  controls to fine-tune the crop.
                </p>

                <div className="settings-photo-actions">
                  <label className="btn btn-small settings-file-button">
                    Choose photo
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={chooseAvatar}
                    />
                  </label>

                  {settings.avatar_data && (
                    <button
                      className="btn btn-small"
                      type="button"
                      onClick={removeAvatar}
                      disabled={saving !== ""}
                    >
                      {saving === "settings"
                        ? "Removing..."
                        : "Remove photo"}
                    </button>
                  )}
                </div>
              </div>
            </div>

            {settings.avatar_data && (
              <div className="avatar-crop-controls">
                <label>
                  <span>
                    Zoom <strong>{crop.zoom}%</strong>
                  </span>

                  <input
                    type="range"
                    min="100"
                    max="250"
                    step="5"
                    value={crop.zoom}
                    onChange={(event) =>
                      setCrop({
                        ...crop,
                        zoom: Number(event.target.value),
                      })
                    }
                  />
                </label>

                <label>
                  <span>Horizontal position</span>

                  <input
                    type="range"
                    min="0"
                    max="100"
                    value={crop.horizontal}
                    onChange={(event) =>
                      setCrop({
                        ...crop,
                        horizontal: Number(event.target.value),
                      })
                    }
                  />
                </label>

                <label>
                  <span>Vertical position</span>

                  <input
                    type="range"
                    min="0"
                    max="100"
                    value={crop.vertical}
                    onChange={(event) =>
                      setCrop({
                        ...crop,
                        vertical: Number(event.target.value),
                      })
                    }
                  />
                </label>
              </div>
            )}

            <div className="settings-fields">
              <label className="settings-field">
                <span>Full name</span>

                <input
                  className="input input-pill"
                  autoComplete="name"
                  value={settings.full_name}
                  onChange={(event) =>
                    setSettings({
                      ...settings,
                      full_name: event.target.value,
                    })
                  }
                />
              </label>

              <label className="settings-field">
                <span>Email address</span>

                <input
                  className="input input-pill"
                  type="email"
                  autoComplete="email"
                  required
                  value={settings.email}
                  onChange={(event) =>
                    setSettings({
                      ...settings,
                      email: event.target.value,
                    })
                  }
                />
              </label>

              <label className="settings-field">
                <span>
                  Phone number <small>(optional)</small>
                </span>

                <input
                  className="input input-pill"
                  type="tel"
                  autoComplete="tel"
                  placeholder="+1 555 123 4567"
                  value={settings.phone}
                  onChange={(event) =>
                    setSettings({
                      ...settings,
                      phone: event.target.value,
                    })
                  }
                />
              </label>

              <label className="settings-field">
                <span>College / University</span>

                <input
                  className="input input-pill"
                  autoComplete="organization"
                  value={settings.college}
                  onChange={(event) =>
                    setSettings({
                      ...settings,
                      college: event.target.value,
                    })
                  }
                />
              </label>

              <label className="settings-field">
                <span>Degree and branch</span>

                <input
                  className="input input-pill"
                  placeholder="e.g. B.Tech, Computer Science"
                  value={settings.degree}
                  onChange={(event) =>
                    setSettings({
                      ...settings,
                      degree: event.target.value,
                    })
                  }
                />
              </label>

              <label className="settings-field">
                <span>Graduation year</span>

                <input
                  className="input input-pill"
                  inputMode="numeric"
                  placeholder="e.g. 2026"
                  value={settings.graduation_year}
                  onChange={(event) =>
                    setSettings({
                      ...settings,
                      graduation_year: event.target.value,
                    })
                  }
                />
              </label>

              <label className="settings-field">
                <span>Current career status</span>

                <select
                  className="input input-pill settings-select"
                  value={settings.career_status}
                  onChange={(event) => {
                    const value = event.target.value;

                    if (
                      value === "Student" ||
                      value === "Fresher" ||
                      value === "Experienced"
                    ) {
                      setSettings({
                        ...settings,
                        career_status: value,
                      });
                    }
                  }}
                >
                  <option value="Student">Student</option>
                  <option value="Fresher">Fresher</option>
                  <option value="Experienced">Experienced</option>
                </select>
              </label>
            </div>

            <div className="settings-form-footer">
              <span>
                Changes are saved to your account and used to personalize
                coaching.
              </span>

              <button
                className="btn btn-primary"
                type="submit"
                disabled={saving !== ""}
              >
                {saving === "settings" ? "Saving..." : "Save settings"}
              </button>
            </div>
          </form>

          <ThemeSwitch />

          <SettingsPreferences />

          {/* Welcome tour replay */}
          <section className="settings-security-card">
            <div className="settings-card-heading">
              <div>
                <span className="settings-eyebrow">GETTING STARTED</span>
                <h2>Welcome to Clarivox</h2>
              </div>

              <span className="settings-step">03</span>
            </div>

            <p>
              Want to explore Clarivox again? Take a quick guided tour of
              the dashboard, interview tools, coding practice, progress
              tracking, and other features.
            </p>

            <div className="settings-form-footer">
              <span>
                You can replay this introduction whenever you need it.
              </span>

              <button
                className="btn btn-primary"
                type="button"
                onClick={replayOnboarding}
                disabled={saving !== ""}
              >
                {saving === "onboarding"
                  ? "Preparing tour..."
                  : "Replay welcome tour"}
              </button>
            </div>
          </section>

          <section className="settings-security-card">
            <div className="settings-card-heading">
              <div>
                <span className="settings-eyebrow">SECURITY</span>
                <h2>Change password</h2>
              </div>

              <span className="settings-step">02</span>
            </div>

            <form onSubmit={changePassword}>
              <div className="settings-fields">
                <label className="settings-field">
                  <span>Current password</span>

                  <input
                    className="input input-pill"
                    type="password"
                    autoComplete="current-password"
                    required
                    value={passwords.current}
                    onChange={(event) =>
                      setPasswords({
                        ...passwords,
                        current: event.target.value,
                      })
                    }
                  />
                </label>

                <label className="settings-field">
                  <span>New password</span>

                  <input
                    className="input input-pill"
                    type="password"
                    autoComplete="new-password"
                    minLength={8}
                    required
                    value={passwords.next}
                    onChange={(event) =>
                      setPasswords({
                        ...passwords,
                        next: event.target.value,
                      })
                    }
                  />
                </label>

                <label className="settings-field">
                  <span>Confirm new password</span>

                  <input
                    className="input input-pill"
                    type="password"
                    autoComplete="new-password"
                    minLength={8}
                    required
                    value={passwords.confirm}
                    onChange={(event) =>
                      setPasswords({
                        ...passwords,
                        confirm: event.target.value,
                      })
                    }
                  />
                </label>
              </div>

              <div className="settings-form-footer">
                <span>Choose a password with at least 8 characters.</span>

                <button
                  className="btn"
                  type="submit"
                  disabled={saving !== ""}
                >
                  {saving === "password"
                    ? "Updating..."
                    : "Update password"}
                </button>
              </div>
            </form>
          </section>

          <form className="settings-delete-card" onSubmit={removeAccount}>
            <div>
              <span className="settings-eyebrow">PERMANENT ACTION</span>
              <h2>Delete account</h2>

              <p>
                This permanently removes your profile and saved practice
                data. This cannot be undone.
              </p>
            </div>

            <div className="settings-delete-fields">
              <label className="settings-field">
                <span>Current password</span>

                <input
                  className="input input-pill"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={deletePassword}
                  onChange={(event) =>
                    setDeletePassword(event.target.value)
                  }
                />
              </label>

              <label className="settings-field">
                <span>Type DELETE to confirm</span>

                <input
                  className="input input-pill"
                  required
                  value={deleteConfirmation}
                  onChange={(event) =>
                    setDeleteConfirmation(event.target.value)
                  }
                />
              </label>
            </div>

            <button
              className="btn btn-danger"
              type="submit"
              disabled={
                saving !== "" || deleteConfirmation !== "DELETE"
              }
            >
              {saving === "delete"
                ? "Deleting account..."
                : "Delete account permanently"}
            </button>
          </form>
        </>
      )}

      {showAvatarPreview && settings.avatar_data && (
        <div
          className="avatar-preview-backdrop"
          role="presentation"
          onClick={() => setShowAvatarPreview(false)}
        >
          <div
            className="avatar-preview-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Profile photo preview"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              className="avatar-preview-close"
              onClick={() => setShowAvatarPreview(false)}
              aria-label="Close avatar preview"
            >
              ×
            </button>

            <div className="avatar-preview-frame">
              <img
                className="avatar-preview-large"
                src={settings.avatar_data}
                alt="Profile photo"
                style={{
                  objectPosition: `${crop.horizontal}% ${crop.vertical}%`,
                  transform: `scale(${crop.zoom / 100})`,
                  transformOrigin: `${crop.horizontal}% ${crop.vertical}%`,
                }}
              />
            </div>

            <p>Click outside or press Escape to close.</p>
          </div>
        </div>
      )}
    </div>
  );
}