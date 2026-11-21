import { cn } from "cn";
import { FolderGit2, History, type LucideIcon, Moon, Settings, Sun } from "lucide-react";
import type { ReactNode } from "react";
import { useConnection, usePrototype } from "@/api/provider";
import { useAppInfo } from "@/api/queries";
import { OfflineBanner, SessionExpired } from "@/components/states";
import { Button } from "@/components/ui/button";
import { href, type Route, type Section, sectionOf } from "@/lib/nav";
import { type Theme, useTheme } from "@/lib/theme";

const items: { section: Section; label: string; icon: LucideIcon; to: Route }[] = [
  { section: "repos", label: "Repositories", icon: FolderGit2, to: { name: "repos" } },
  { section: "scans", label: "Scans", icon: History, to: { name: "scans" } },
  { section: "settings", label: "Settings", icon: Settings, to: { name: "settings" } },
];

function Wordmark() {
  return (
    <a href="#/" className="flex items-center gap-2 font-semibold tracking-tight">
      <span className="grid size-7 place-items-center rounded-md bg-primary text-sm font-bold text-primary-foreground">
        p
      </span>
      patchit
    </a>
  );
}

function ThemeButton({ theme, toggle }: { theme: Theme; toggle: () => void }) {
  const dark = theme === "dark";
  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={toggle}
      aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
    >
      {dark ? <Sun /> : <Moon />}
    </Button>
  );
}

function Version() {
  const app = useAppInfo().data;
  if (!app) return null;
  return (
    <p className="text-xs text-muted-foreground">
      patchit {app.version} · {app.mode}
    </p>
  );
}

// A sidebar on wide screens, and a top bar with a bottom tab bar below 768 px
export function AppShell({ route, children }: { route: Route; children: ReactNode }) {
  const current = sectionOf(route);
  const [theme, toggle] = useTheme();
  const connection = useConnection();
  const Panel = usePrototype()?.Panel;
  return (
    <div className="min-h-dvh md:grid md:grid-cols-[15rem_1fr]">
      <aside className="sticky top-0 hidden h-dvh flex-col gap-6 border-r bg-sidebar p-4 md:flex">
        <Wordmark />
        <nav aria-label="Main" className="flex flex-col gap-1">
          {items.map(({ section, label, icon: Icon, to }) => (
            <a
              key={section}
              href={href(to)}
              aria-current={current === section ? "page" : undefined}
              className={cn(
                "flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground",
                current === section && "bg-muted font-medium text-foreground",
              )}
            >
              <Icon className="size-4" />
              {label}
            </a>
          ))}
        </nav>
        <div className="mt-auto flex flex-col gap-3">
          <Version />
          <div className="flex items-center justify-between">
            {Panel ? <Panel /> : <span />}
            <ThemeButton theme={theme} toggle={toggle} />
          </div>
        </div>
      </aside>

      <header className="sticky top-0 z-30 flex items-center justify-between border-b bg-background/95 px-4 py-2 backdrop-blur md:hidden">
        <Wordmark />
        <div className="flex items-center gap-1">
          {Panel && <Panel />}
          <ThemeButton theme={theme} toggle={toggle} />
        </div>
      </header>

      <main className="min-w-0 px-4 pt-5 pb-24 md:px-8 md:pt-8 md:pb-12">
        <div className="mx-auto max-w-5xl">
          {connection === "unreachable" && <OfflineBanner />}
          {connection === "no_session" ? <SessionExpired /> : children}
        </div>
      </main>

      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-3 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
      >
        {items.map(({ section, label, icon: Icon, to }) => (
          <a
            key={section}
            href={href(to)}
            aria-current={current === section ? "page" : undefined}
            className={cn(
              "flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs text-muted-foreground",
              current === section && "font-medium text-primary",
            )}
          >
            <Icon className="size-5" />
            {label}
          </a>
        ))}
      </nav>
    </div>
  );
}
