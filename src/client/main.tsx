import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { pref } from "./api";
import { App } from "./App";
import { applyTheme } from "./components/ThemeToggle";
import "./styles.css";

applyTheme(pref("theme", "system"));
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
