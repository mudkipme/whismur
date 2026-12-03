import { Link } from "react-router-dom";
import { Loader2 } from "lucide-react";

import { NewTranscription } from "@/components/NewTranscription";
import { TaskItem } from "@/components/TaskItem";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useNow, useTasks } from "@/hooks/useTasks";

export default function TasksPage() {
  const { data = [], isLoading, isError } = useTasks();
  const tasks = data.filter((task) => task.status !== "completed");
  const now = useNow(tasks.length > 0);
  useDocumentTitle();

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
          <div className="py-10 text-center text-sm text-destructive">Failed to load tasks.</div>
        ) : tasks.length === 0 ? (
          <p className="rounded-lg border border-dashed py-8 text-center text-sm text-muted-foreground">
            Nothing in progress. Finished work is in{" "}
            <Link to="/transcriptions" className="underline">
              Transcriptions
            </Link>
            .
          </p>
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
