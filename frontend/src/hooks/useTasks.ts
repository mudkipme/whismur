import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { listTasks } from "@/api";

/** All tasks, kept live by the app-wide event stream. */
export function useTasks() {
  return useQuery({ queryKey: ["tasks"], queryFn: listTasks });
}

/** A clock for relative times that ticks every 30 seconds. */
export function useNow(enabled = true) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [enabled]);
  return now;
}
