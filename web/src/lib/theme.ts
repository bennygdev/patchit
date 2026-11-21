import { useEffect, useState } from "react";

export type Theme = "light" | "dark";

const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
const system = (): Theme => (systemDark.matches ? "dark" : "light");

function saved(): Theme | null {
  try {
    const value = localStorage.getItem("theme");
    return value === "light" || value === "dark" ? value : null;
  } catch {
    return null;
  }
}

function remember(theme: Theme) {
  try {
    // Choosing what the system already shows means following the system again
    if (theme === system()) localStorage.removeItem("theme");
    else localStorage.setItem("theme", theme);
  } catch {
    // Storage can be blocked; the choice still holds until the page reloads
  }
}

// Light or dark: starts from the system; a choice is remembered in this browser only
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => saved() ?? system());

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", theme === "dark" ? "#0a0a0a" : "#ffffff");
  }, [theme]);

  useEffect(() => {
    const follow = () => {
      if (!saved()) setTheme(system());
    };
    systemDark.addEventListener("change", follow);
    return () => systemDark.removeEventListener("change", follow);
  }, []);

  const toggle = () => {
    const next = theme === "dark" ? "light" : "dark";
    remember(next);
    setTheme(next);
  };

  return [theme, toggle] as const;
}
