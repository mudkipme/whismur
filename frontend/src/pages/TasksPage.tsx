import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Inbox, Loader2 } from "lucide-react";

import { listTasks } from "@/api";
import { NewTranscription } from "@/components/NewTranscription";
import { TaskItem } from "@/components/TaskItem";

export default function TasksPage() {
  const {
    data: tasks = [],
    isLoading,
    isError,
  } = useQuery({ queryKey: ["tasks"], queryFn: listTasks });

  const [now, setNow] = useState(() => Date.now());
  const hasTasks = tasks.length > 0;
  useEffect(() => {
    if (!hasTasks) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [hasTasks]);

  return (
    <div className="space-y-6">
      <NewTranscription />

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Tasks</h2>

        {isLoading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" /> Loading tasks…
          </div>
        ) : isError ? (
          <div className="py-10 text-center text-sm text-destructive">
            Failed to load tasks.
          </div>
        ) : tasks.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed py-12 text-muted-foreground">
            <Inbox className="h-8 w-8" />
            <p className="text-sm">No transcriptions yet.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {tasks.map((task) => (
              <TaskItem key={task.id} task={task} now={now} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
