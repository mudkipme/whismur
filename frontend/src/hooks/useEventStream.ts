import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";

import type { Task } from "@/api";

/**
 * Opens a single SSE connection to /api/events and keeps the TanStack Query
 * cache live without polling.
 *
 * Named events:
 *  - `task`         -> full Task JSON; merged into the ['tasks'] cache.
 *  - `task_deleted` -> { id };       removed from the ['tasks'] cache.
 *  - `models`       -> (no payload); invalidates ['models'].
 *  - `ping`         -> ignored (keep-alive).
 *
 * EventSource auto-reconnects on drops, so no manual retry logic is needed.
 */
export function useEventStream() {
  const queryClient = useQueryClient();

  useEffect(() => {
    const source = new EventSource("/api/events");

    const upsertTask = (incoming: Task) => {
      queryClient.setQueryData<Task[]>(["tasks"], (prev) => {
        const list = prev ?? [];
        const idx = list.findIndex((t) => t.id === incoming.id);
        if (idx === -1) {
          // newest first
          return [incoming, ...list];
        }
        const next = list.slice();
        next[idx] = { ...next[idx], ...incoming };
        return next;
      });
      // Keep any single-task cache in sync too.
      queryClient.setQueryData<Task>(["task", incoming.id], incoming);
    };

    const removeTask = (id: string) => {
      queryClient.setQueryData<Task[]>(["tasks"], (prev) =>
        (prev ?? []).filter((t) => t.id !== id),
      );
      queryClient.removeQueries({ queryKey: ["task", id] });
    };

    const onTask = (event: MessageEvent) => {
      try {
        upsertTask(JSON.parse(event.data) as Task);
      } catch {
        /* ignore malformed payloads */
      }
    };

    const onTaskDeleted = (event: MessageEvent) => {
      try {
        const { id } = JSON.parse(event.data) as { id: string };
        if (id) removeTask(id);
      } catch {
        /* ignore */
      }
    };

    const onModels = () => {
      queryClient.invalidateQueries({ queryKey: ["models"] });
    };

    source.addEventListener("task", onTask as EventListener);
    source.addEventListener("task_deleted", onTaskDeleted as EventListener);
    source.addEventListener("models", onModels as EventListener);

    return () => {
      source.removeEventListener("task", onTask as EventListener);
      source.removeEventListener(
        "task_deleted",
        onTaskDeleted as EventListener,
      );
      source.removeEventListener("models", onModels as EventListener);
      source.close();
    };
  }, [queryClient]);
}
