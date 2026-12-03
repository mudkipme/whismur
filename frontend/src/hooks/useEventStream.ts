import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import type { Task } from "@/api";

/**
 * Opens a single SSE connection to /api/events and keeps the TanStack Query
 * cache live without polling.
 *
 * Named events:
 *  - `task`         -> full Task JSON; merged into the ['tasks'] cache. A task
 *                      that just completed raises a toast linking to it.
 *  - `task_deleted` -> { id };       removed from the ['tasks'] cache.
 *  - `models`       -> (no payload); invalidates ['models'].
 *
 * EventSource auto-reconnects on drops, so no manual retry logic is needed.
 */
export function useEventStream() {
  const queryClient = useQueryClient();
  // Not an effect dependency: its identity changes on every navigation.
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  useEffect(() => {
    const source = new EventSource("/api/events");
    let hadError = false;

    const upsertTask = (incoming: Task) => {
      const previous = queryClient.getQueryData<Task[]>(["tasks"])?.find((t) => t.id === incoming.id);
      if (previous && previous.status !== "completed" && incoming.status === "completed") {
        toast.success(`“${incoming.title}” is ready`, {
          action: { label: "Open", onClick: () => navigateRef.current(`/transcriptions/${incoming.id}`) },
        });
      }
      queryClient.setQueryData<Task[]>(["tasks"], (prev) => {
        const list = prev ?? [];
        const idx = list.findIndex((t) => t.id === incoming.id);
        if (idx === -1) {
          return [incoming, ...list];
        }
        const next = list.slice();
        next[idx] = { ...next[idx], ...incoming };
        return next;
      });
    };

    const removeTask = (id: string) => {
      queryClient.setQueryData<Task[]>(["tasks"], (prev) =>
        (prev ?? []).filter((t) => t.id !== id),
      );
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

    source.onerror = () => {
      hadError = true;
    };
    source.onopen = () => {
      if (hadError) {
        hadError = false;
        queryClient.invalidateQueries({ queryKey: ["tasks"] });
        queryClient.invalidateQueries({ queryKey: ["models"] });
      }
    };

    source.addEventListener("task", onTask as EventListener);
    source.addEventListener("task_deleted", onTaskDeleted as EventListener);
    source.addEventListener("models", onModels as EventListener);

    return () => {
      source.onerror = null;
      source.onopen = null;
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
