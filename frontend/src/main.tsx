import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";
import "./theme-light.css";
import "./theme-accents.css";
import "./button-polish.css";
import "./progress-visuals.css";
import { applyTheme, getTheme } from "./theme";

// Apply the saved background before the first render, so the page never flashes the wrong theme.
applyTheme(getTheme());

// No StrictMode here, so effects run once and don't create duplicate sessions.
createRoot(document.getElementById("root")!).render(<App />);