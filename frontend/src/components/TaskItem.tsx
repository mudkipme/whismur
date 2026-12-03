import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertCircle, Ban, Clock, Trash2 } from "lucide-react";

import {
  ACTIVE_STATUSES,
  ApiError,
  cancelTask,
  deleteTask,
  type Task,
  type TaskStatus,
} from "@/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { formatDuration, relativeTime } from "@/lib/format";

const STATUS_VARIANT: Record<TaskStatus, "default" | "secondary" | "destructive" | "outline"> = {
  preparing: "secondary",
  queued: "secondary",
  running: "default",
  completed: "default",
  failed: "destructive",
  cancelled: "outline",
};

export function TaskItem({ task, now }: { task: Task; now: number }) {
  const cancelMutation = useMutation({
    mutationFn: () => cancelTask(task.id),
    onError: (err: unknown) => toast.error(err instanceof ApiError ? err.message : "Cancel failed"),
  });

  const deleteMutation = useMutation({
    mutationFn: () => deleteTask(task.id),
    onError: (err: unknown) => toast.error(err instanceof ApiError ? err.message : "Delete failed"),
  });

  const active = ACTIVE_STATUSES.includes(task.status);
  const percent = Math.round(task.progress * 100);

  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2">
              <span className="truncate font-medium" title={task.source_name}>
                {task.title}
              </span>
              <Badge variant={STATUS_VARIANT[task.status]} className="shrink-0 capitalize">{task.status}</Badge>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span>{task.model}</span>
              {task.speaker_labels ? (
                <>
                  <span>·</span>
                  <span>speaker labels</span>
                </>
              ) : null}
              {task.duration != null ? (
                <>
                  <span>·</span>
                  <span>{formatDuration(task.duration)}</span>
                </>
              ) : null}
              <span>·</span>
              <span className="inline-flex items-center gap-1" title={new Date(task.created_at).toLocaleString()}>
                <Clock className="h-3 w-3" />
                {relativeTime(task.created_at, now)}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {active ? (
              <Button
                size="sm"
                variant="outline"
                disabled={cancelMutation.isPending}
                onClick={() => cancelMutation.mutate()}
              >
                <Ban className="h-4 w-4" /> Cancel
              </Button>
            ) : (
              <ConfirmDialog
                title="Delete task?"
                description={`This will permanently remove "${task.title}".`}
                confirmLabel="Delete"
                onConfirm={() => deleteMutation.mutate()}
                trigger={
                  <Button
                    size="icon"
                    variant="ghost"
                    className="text-muted-foreground hover:text-destructive"
                    aria-label="Delete task"
                    disabled={deleteMutation.isPending}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                }
              />
            )}
          </div>
        </div>

        {task.status === "running" ? (
          <div className="flex items-center gap-3">
            <Progress value={percent} />
            <span className="w-10 text-right text-xs tabular-nums text-muted-foreground">{percent}%</span>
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
