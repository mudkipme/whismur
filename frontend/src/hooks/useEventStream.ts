import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import type { AiLogin, Chat, Mindmap, ServerEvent, Summary, Task } from "@/api";

type Handlers = { [E in ServerEvent["event"]]: (data: Extract<ServerEvent, { event: E }>["data"]) => void };

/**
 * Opens a single SSE connection to /api/events and keeps the TanStack Query
 * cache live without polling. Finished tasks and summaries raise a toast
 * linking to them. EventSource reconnects by itself; caches are refetched
 * after a drop.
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
    const runningSummaries = new Set<string>();
    const runningMindmaps = new Set<string>();

    const handlers: Handlers = {
      task: (incoming: Task) => {
        const previous = queryClient.getQueryData<Task[]>(["tasks"])?.find((t) => t.id === incoming.id);
        if (previous && previous.status !== "completed" && incoming.status === "completed") {
          toast.success(`“${incoming.title}” is ready`, {
            action: { label: "Open", onClick: () => navigateRef.current(`/transcriptions/${incoming.id}`) },
          });
        }
        queryClient.setQueryData<Task[]>(["tasks"], (prev = []) => {
          const idx = prev.findIndex((t) => t.id === incoming.id);
          if (idx === -1) return [incoming, ...prev];
          const next = prev.slice();
          next[idx] = { ...next[idx], ...incoming };
          return next;
        });
      },
      task_deleted: ({ id }) => {
        queryClient.setQueryData<Task[]>(["tasks"], (prev = []) => prev.filter((t) => t.id !== id));
      },
      models: () => {
        queryClient.invalidateQueries({ queryKey: ["models"] });
      },
      summary: (incoming: Summary) => {
        const key = ["summaries", incoming.task_id];
        const wasRunning =
          runningSummaries.delete(incoming.id) ||
          queryClient.getQueryData<Summary[]>(key)?.find((s) => s.id === incoming.id)?.status === "running";
        if (incoming.status === "running") runningSummaries.add(incoming.id);
        if (wasRunning && incoming.status === "completed") {
          const title = queryClient.getQueryData<Task[]>(["tasks"])?.find((t) => t.id === incoming.task_id)?.title;
          toast.success(title ? `Summary of “${title}” is ready` : "Summary is ready", {
            action: {
              label: "Open",
              onClick: () => navigateRef.current(`/transcriptions/${incoming.task_id}?tab=summary&summary=${incoming.id}`),
            },
          });
        }
        if (!queryClient.getQueryData(key)) return;
        queryClient.setQueryData<Summary[]>(key, (prev = []) => {
          const idx = prev.findIndex((s) => s.id === incoming.id);
          if (idx === -1) return [incoming, ...prev];
          const next = prev.slice();
          next[idx] = incoming;
          return next;
        });
      },
      summary_deleted: ({ id, task_id }) => {
        queryClient.setQueryData<Summary[]>(["summaries", task_id], (prev) => prev?.filter((s) => s.id !== id));
      },
      mindmap: (incoming: Mindmap) => {
        const key = ["mindmaps", incoming.task_id];
        const wasRunning =
          runningMindmaps.delete(incoming.id) ||
          queryClient.getQueryData<Mindmap[]>(key)?.find((m) => m.id === incoming.id)?.status === "running";
        if (incoming.status === "running") runningMindmaps.add(incoming.id);
        if (wasRunning && incoming.status === "completed") {
          const title = queryClient.getQueryData<Task[]>(["tasks"])?.find((t) => t.id === incoming.task_id)?.title;
          toast.success(title ? `Mind map of “${title}” is ready` : "Mind map is ready", {
            action: {
              label: "Open",
              onClick: () => navigateRef.current(`/transcriptions/${incoming.task_id}?tab=mindmap&mindmap=${incoming.id}`),
            },
          });
        }
        if (!queryClient.getQueryData(key)) return;
        queryClient.setQueryData<Mindmap[]>(key, (prev = []) => {
          const idx = prev.findIndex((m) => m.id === incoming.id);
          if (idx === -1) return [incoming, ...prev];
          const next = prev.slice();
          next[idx] = incoming;
          return next;
        });
      },
      mindmap_deleted: ({ id, task_id }) => {
        queryClient.setQueryData<Mindmap[]>(["mindmaps", task_id], (prev) => prev?.filter((m) => m.id !== id));
      },
      chat: (incoming: Chat) => {
        const key = ["chats", incoming.task_id];
        const previous = queryClient.getQueryData<Chat[]>(key)?.find((c) => c.id === incoming.id);
        if (previous?.busy !== incoming.busy) queryClient.invalidateQueries({ queryKey: ["chat-messages", incoming.id] });
        if (!queryClient.getQueryData(key)) return;
        queryClient.setQueryData<Chat[]>(key, (prev = []) => [incoming, ...prev.filter((c) => c.id !== incoming.id)]);
      },
      chat_deleted: ({ id, task_id }) => {
        queryClient.setQueryData<Chat[]>(["chats", task_id], (prev) => prev?.filter((c) => c.id !== id));
        queryClient.removeQueries({ queryKey: ["chat-messages", id] });
      },
      ai_login: (login: AiLogin) => {
        queryClient.setQueryData(["ai-login", login.id], login);
      },
      ai_providers: () => {
        queryClient.invalidateQueries({ queryKey: ["ai-providers"] });
        queryClient.invalidateQueries({ queryKey: ["ai-models"] });
        queryClient.invalidateQueries({ queryKey: ["ai-recent-models"] });
      },
    };

    const listeners = Object.entries(handlers).map(([event, handle]) => {
      const listener = (message: MessageEvent) => {
        try {
          (handle as (data: unknown) => void)(JSON.parse(message.data));
        } catch {
          // Ignore malformed payloads.
        }
      };
      source.addEventListener(event, listener as EventListener);
      return () => source.removeEventListener(event, listener as EventListener);
    });

    source.onerror = () => {
      hadError = true;
    };
    source.onopen = () => {
      if (!hadError) return;
      hadError = false;
      for (const key of ["tasks", "models", "summaries", "mindmaps", "chats", "chat-messages", "ai-providers", "ai-models", "ai-recent-models", "ai-login"]) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
    };

    return () => {
      source.onerror = null;
      source.onopen = null;
      listeners.forEach((remove) => remove());
      source.close();
    };
  }, [queryClient]);
}
