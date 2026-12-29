// Base styles first, so each page's own stylesheet (imported by its component) can override them.
import "./styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { pref } from "./api";
import { App } from "./App";
import { applyTheme } from "./components/ThemeToggle";

applyTheme(pref("theme", "system"));
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
