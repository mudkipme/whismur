import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AlertCircle,
  Ban,
  Clock,
  Download,
  Trash2,
} from "lucide-react";

import {
  ApiError,
  cancelTask,
  deleteTask,
  downloadUrl,
  type Task,
  type TaskStatus,
} from "@/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { formatDuration, relativeTime } from "@/lib/format";

const STATUS_VARIANT: Record<
  TaskStatus,
  "default" | "secondary" | "destructive" | "outline"
> = {
  queued: "secondary",
  downloading: "secondary",
  running: "default",
  completed: "default",
  failed: "destructive",
  cancelled: "outline",
};

const STATUS_CLASS: Partial<Record<TaskStatus, string>> = {
  running: "bg-blue-600 text-white hover:bg-blue-600/90",
  completed: "bg-emerald-600 text-white hover:bg-emerald-600/90",
  downloading: "bg-amber-500 text-white hover:bg-amber-500/90",
};

export function TaskItem({ task }: { task: Task }) {
  const queryClient = useQueryClient();

  const cancelMutation = useMutation({
    mutationFn: () => cancelTask(task.id),
    onSuccess: (res) => toast.success(res.message ?? "Task cancelled"),
    onError: (err: unknown) =>
      toast.error(err instanceof ApiError ? err.message : "Cancel failed"),
  });

  const deleteMutation = useMutation({
    mutationFn: () => deleteTask(task.id),
    onSuccess: (res) => {
      toast.success(res.message ?? "Task deleted");
      queryClient.invalidateQueries({ queryKey: ["tasks"] });
    },
    onError: (err: unknown) =>
      toast.error(err instanceof ApiError ? err.message : "Delete failed"),
  });

  const inProgress =
    task.status === "queued" ||
    task.status === "downloading" ||
    task.status === "running";
  const showProgress =
    task.status === "downloading" || task.status === "running";

  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2">
              <span className="truncate font-medium" title={task.source_name}>
                {task.source_name}
              </span>
              <Badge
                variant={STATUS_VARIANT[task.status]}
                className={STATUS_CLASS[task.status]}
              >
                {task.status}
              </Badge>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span>{task.model}</span>
              <span>·</span>
              <span className="uppercase">{task.output_format}</span>
              {task.language ? (
                <>
                  <span>·</span>
                  <span>
                    {task.language}
                    {task.language_probability != null
                      ? ` (${Math.round(task.language_probability * 100)}%)`
                      : ""}
                  </span>
                </>
              ) : null}
              {task.audio_duration != null ? (
                <>
                  <span>·</span>
                  <span>{formatDuration(task.audio_duration)}</span>
                </>
              ) : null}
              <span>·</span>
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3 w-3" />
                {relativeTime(task.created_at)}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {task.result_available ? (
              <Button asChild size="sm" variant="outline">
                <a href={downloadUrl(task)} download>
                  <Download className="h-4 w-4" /> Download
                </a>
              </Button>
            ) : null}
            {inProgress ? (
              <Button
                size="sm"
                variant="outline"
                disabled={cancelMutation.isPending}
                onClick={() => cancelMutation.mutate()}
              >
                <Ban className="h-4 w-4" /> Cancel
              </Button>
            ) : null}
            <ConfirmDialog
              title="Delete task?"
              description={`This will permanently remove "${task.source_name}" and its result.`}
              confirmLabel="Delete"
              onConfirm={() => deleteMutation.mutate()}
              trigger={
                <Button
                  size="icon"
                  variant="ghost"
                  className="text-muted-foreground hover:text-destructive"
                  aria-label="Delete task"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              }
            />
          </div>
        </div>

        {showProgress ? (
          <div className="space-y-1">
            <Progress value={Math.round((task.progress ?? 0) * 100)} />
            <div className="text-right text-xs text-muted-foreground">
              {Math.round((task.progress ?? 0) * 100)}%
            </div>
          </div>
        ) : null}

        {task.status === "failed" && task.error ? (
          <div className="flex items-start gap-2 rounded-md bg-destructive/10 p-2 text-xs text-destructive">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span className="break-words">{task.error}</span>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
