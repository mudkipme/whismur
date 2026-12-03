import { useMemo, useState } from "react";
import { Check, Search } from "lucide-react";

import type { AiModel } from "@/api";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export function remembered(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage unavailable; the choice just isn't remembered.
  }
}

export const modelKey = (model: AiModel) => `${model.provider}/${model.id}`;

export function ModelPicker({ models, value, onChange }: { models: AiModel[]; value: string; onChange: (key: string) => void }) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const groups = useMemo(() => {
    const byProvider = new Map<string, AiModel[]>();
    for (const model of models) {
      const haystack = `${model.provider_name} ${model.name} ${model.id}`.toLowerCase();
      if (needle && !needle.split(/\s+/).every((term) => haystack.includes(term))) continue;
      byProvider.set(model.provider_name, [...(byProvider.get(model.provider_name) ?? []), model]);
    }
    return [...byProvider];
  }, [models, needle]);

  return (
    <div className="rounded-md border">
      <div className="relative border-b">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search models"
          aria-label="Search models"
          className="border-0 pl-8 focus-visible:ring-0 focus-visible:ring-offset-0"
        />
      </div>
      <div role="listbox" aria-label="Model" className="max-h-64 overflow-y-auto p-1">
        {groups.map(([provider, items]) => (
          <div key={provider}>
            <div className="px-2 pb-1 pt-2 text-xs font-medium text-muted-foreground">{provider}</div>
            {items.map((model) => {
              const key = modelKey(model);
              const selected = key === value;
              return (
                <button
                  key={key}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => onChange(key)}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent",
                    selected && "bg-accent",
                  )}
                >
                  <Check className={cn("h-4 w-4 shrink-0", selected ? "opacity-100" : "opacity-0")} />
                  <span className="min-w-0 flex-1 truncate">{model.name}</span>
                </button>
              );
            })}
          </div>
        ))}
        {!groups.length ? <p className="px-2 py-4 text-center text-sm text-muted-foreground">No models match.</p> : null}
      </div>
    </div>
  );
}
