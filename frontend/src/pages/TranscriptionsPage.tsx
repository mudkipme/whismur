import { useState } from "react";
import { Link } from "react-router-dom";
import { Inbox, Loader2, Search } from "lucide-react";

import { DownloadMenu, ManageMenu } from "@/components/TranscriptionMenus";
import { Input } from "@/components/ui/input";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useNow, useTasks } from "@/hooks/useTasks";
import { formatDuration, relativeTime } from "@/lib/format";

export default function TranscriptionsPage() {
  const { data = [], isLoading, isError } = useTasks();
  const [query, setQuery] = useState("");
  const transcriptions = data.filter((task) => task.status === "completed");
  const needle = query.trim().toLowerCase();
  const visible = needle ? transcriptions.filter((t) => t.title.toLowerCase().includes(needle)) : transcriptions;
  const now = useNow(transcriptions.length > 0);
  useDocumentTitle("Transcriptions");

  if (isLoading) {
    return (
      <div className="flex items-center justify-center gap-2 py-10 text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" /> Loading transcriptions…
      </div>
    );
  }
  if (isError) {
    return <div className="py-10 text-center text-sm text-destructive">Failed to load transcriptions.</div>;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Transcriptions</h1>
        {transcriptions.length > 0 ? (
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search titles"
              aria-label="Search titles"
              className="pl-8"
            />
          </div>
        ) : null}
      </div>

      {transcriptions.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed py-12 text-muted-foreground">
          <Inbox className="h-8 w-8" />
          <p className="text-sm">
            No transcriptions yet.{" "}
            <Link to="/" className="underline">
              Start one
            </Link>
            .
          </p>
        </div>
      ) : visible.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">No titles match “{query.trim()}”.</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {visible.map((task) => (
            <li key={task.id} className="flex items-center gap-3 px-4 py-3 hover:bg-accent/50">
              <Link to={`/transcriptions/${task.id}`} className="min-w-0 flex-1 space-y-1">
                <div className="truncate font-medium">{task.title}</div>
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <span>{formatDuration(task.duration)}</span>
                  {task.language ? <span>{task.language}</span> : null}
                  <span>{task.model}</span>
                  <span title={new Date(task.created_at).toLocaleString()}>{relativeTime(task.completed_at ?? task.created_at, now)}</span>
                </div>
              </Link>
              <DownloadMenu task={task} iconOnly />
              <ManageMenu task={task} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
