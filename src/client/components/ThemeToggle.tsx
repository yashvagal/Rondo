import { Monitor, Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { pref, setPref } from "../api";

type Theme = "system" | "light" | "dark";

export function applyTheme(t: Theme) {
  if (t === "system") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", t);
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(() => pref<Theme>("theme", "system"));
  useEffect(() => {
    applyTheme(theme);
    setPref("theme", theme);
  }, [theme]);
  const next: Record<Theme, Theme> = { system: "light", light: "dark", dark: "system" };
  const label = theme === "system" ? "Theme: match device" : theme === "light" ? "Theme: light" : "Theme: dark";
  return (
    <button type="button" className="icon-btn" onClick={() => setTheme(next[theme])} aria-label={`${label}. Change theme`} title={label}>
      {theme === "system" ? <Monitor className="icon" /> : theme === "light" ? <Sun className="icon" /> : <Moon className="icon" />}
    </button>
  );
}
