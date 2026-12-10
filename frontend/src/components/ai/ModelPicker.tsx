import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Search } from "lucide-react";

import { type AiModel, type AiModelChoice, fitThinkingLevel, listAiModels, listRecentModels, type ThinkingLevel } from "@/api";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

const DEFAULT_LEVEL: ThinkingLevel = "medium";

const LEVEL_LABELS: Record<ThinkingLevel, string> = {
  off: "Off",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
};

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

const sameModel = (model: AiModel, choice: Pick<AiModelChoice, "provider" | "model">) =>
  model.provider === choice.provider && model.id === choice.model;

/** The model's name with its effort, when it reasons. */
export function modelLabel(model: string, level: ThinkingLevel | null | undefined): string {
  return level && level !== "off" ? `${model} · ${LEVEL_LABELS[level]}` : model;
}

/** Pick a model with the effort it last ran with, or a default it supports. */
function choose(model: AiModel, recent: AiModelChoice[]): AiModelChoice {
  const level = recent.find((choice) => sameModel(model, choice))?.thinking_level ?? DEFAULT_LEVEL;
  return { provider: model.provider, model: model.id, thinking_level: fitThinkingLevel(model.thinking_levels, level) };
}

/**
 * The model and effort to use: what was picked here, else `fallback` (such as a chat's current model),
 * else the most recent choice, else the only model.
 */
export function useModelChoice(fallback?: Partial<AiModelChoice> | null) {
  const models = useQuery({ queryKey: ["ai-models"], queryFn: listAiModels });
  const recent = useQuery({ queryKey: ["ai-recent-models"], queryFn: listRecentModels });
  const [picked, setPicked] = useState<AiModelChoice | null>(null);

  const all = models.data ?? [];
  const recentChoices = recent.data ?? [];
  let choice: AiModelChoice | null = null;
  for (const candidate of [picked, fallback, ...recentChoices]) {
    const model = candidate?.provider && candidate.model ? all.find((m) => sameModel(m, candidate as AiModelChoice)) : undefined;
    if (!model) continue;
    const level = candidate?.thinking_level ?? choose(model, recentChoices).thinking_level;
    choice = { provider: model.provider, model: model.id, thinking_level: fitThinkingLevel(model.thinking_levels, level) };
    break;
  }
  if (!choice && all.length === 1) choice = choose(all[0]!, recentChoices);

  return {
    models: all,
    recent: recentChoices,
    model: choice ? all.find((m) => sameModel(m, choice)) : undefined,
    choice,
    setChoice: setPicked,
    isLoading: models.isLoading || recent.isLoading,
  };
}

export function ModelPicker({
  models,
  recent,
  value,
  onChange,
}: {
  models: AiModel[];
  recent: AiModelChoice[];
  value: AiModelChoice | null;
  onChange: (choice: AiModelChoice) => void;
}) {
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
  const recentModels = needle
    ? []
    : recent.flatMap((choice) => {
        const model = models.find((m) => sameModel(m, choice));
        return model ? [{ choice, model }] : [];
      });

  const option = (key: string, selected: boolean, onClick: () => void, name: string, detail?: string) => (
    <button
      key={key}
      type="button"
      role="option"
      aria-selected={selected}
      onClick={onClick}
      className={cn("flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent", selected && "bg-accent")}
    >
      <Check className={cn("h-4 w-4 shrink-0", selected ? "opacity-100" : "opacity-0")} />
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {detail ? <span className="shrink-0 text-xs text-muted-foreground">{detail}</span> : null}
    </button>
  );
  const heading = (text: string) => <div className="px-2 pb-1 pt-2 text-xs font-medium text-muted-foreground">{text}</div>;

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
        {recentModels.length ? (
          <div>
            {heading("Recent")}
            {recentModels.map(({ choice, model }) =>
              option(
                `recent:${model.provider}/${model.id}`,
                value !== null && sameModel(model, value) && value.thinking_level === choice.thinking_level,
                () => onChange(choice),
                model.name,
                [model.provider_name, model.thinking_levels.length > 1 ? LEVEL_LABELS[choice.thinking_level] : null]
                  .filter(Boolean)
                  .join(" · "),
              ),
            )}
          </div>
        ) : null}
        {groups.map(([provider, items]) => (
          <div key={provider}>
            {heading(provider)}
            {items.map((model) =>
              option(
                `${model.provider}/${model.id}`,
                value !== null && sameModel(model, value),
                () => onChange(value && sameModel(model, value) ? value : choose(model, recent)),
                model.name,
              ),
            )}
          </div>
        ))}
        {!groups.length ? <p className="px-2 py-4 text-center text-sm text-muted-foreground">No models match.</p> : null}
      </div>
    </div>
  );
}

/** Reasoning effort for a model that offers a choice; renders nothing otherwise. */
export function EffortSelect({
  model,
  value,
  onChange,
  id,
  className,
}: {
  model: AiModel | undefined;
  value: AiModelChoice | null;
  onChange: (choice: AiModelChoice) => void;
  id?: string;
  className?: string;
}) {
  if (!model || !value || model.thinking_levels.length <= 1) return null;
  return (
    <Select value={value.thinking_level} onValueChange={(level) => onChange({ ...value, thinking_level: level as ThinkingLevel })}>
      <SelectTrigger id={id} aria-label="Reasoning effort" className={className}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {model.thinking_levels.map((level) => (
          <SelectItem key={level} value={level}>
            {LEVEL_LABELS[level]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
