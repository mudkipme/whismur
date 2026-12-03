import type { ReactNode } from "react";
import { Link, NavLink, Navigate, Route, Routes } from "react-router-dom";
import { Boxes, FileText, ListChecks, Sparkles } from "lucide-react";

import { ThemeMenu } from "@/components/ThemeMenu";
import { cn } from "@/lib/utils";
import { useEventStream } from "@/hooks/useEventStream";
import TasksPage from "@/pages/TasksPage";
import TranscriptionsPage from "@/pages/TranscriptionsPage";
import TranscriptionPage from "@/pages/TranscriptionPage";
import ModelsPage from "@/pages/ModelsPage";
import AiPage from "@/pages/AiPage";

function NavItem({
  to,
  end = false,
  icon: Icon,
  children,
}: {
  to: string;
  end?: boolean;
  icon: typeof ListChecks;
  children: ReactNode;
}) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        cn(
          "inline-flex items-center gap-2 rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-3",
          isActive
            ? "bg-secondary text-secondary-foreground"
            : "text-muted-foreground hover:text-foreground",
        )
      }
    >
      <Icon className="h-4 w-4" />
      <span className="sr-only sm:not-sr-only">{children}</span>
    </NavLink>
  );
}

export default function App() {
  // Single SSE connection for the whole app — keeps caches live.
  useEventStream();

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-40 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-2 px-4">
          <Link to="/" className="flex items-center gap-2 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <img src="/favicon.svg" alt="" className="h-7 w-7 shrink-0" />
            <span className="text-lg font-semibold tracking-tight">Whismur</span>
          </Link>
          <div className="flex items-center gap-1 sm:gap-2">
            <nav className="flex items-center gap-0.5 sm:gap-1">
              <NavItem to="/" end icon={ListChecks}>
                Tasks
              </NavItem>
              <NavItem to="/transcriptions" icon={FileText}>
                Transcriptions
              </NavItem>
              <NavItem to="/models" icon={Boxes}>
                Models
              </NavItem>
              <NavItem to="/ai" icon={Sparkles}>
                AI
              </NavItem>
            </nav>
            <ThemeMenu />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-6">
        <Routes>
          <Route path="/" element={<TasksPage />} />
          <Route path="/transcriptions" element={<TranscriptionsPage />} />
          <Route path="/transcriptions/:id" element={<TranscriptionPage />} />
          <Route path="/models" element={<ModelsPage />} />
          <Route path="/ai" element={<AiPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  );
}
