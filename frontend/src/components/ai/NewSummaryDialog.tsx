import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check, Loader2, Search } from "lucide-react";

import { ApiError, createSummary, listAiModels, listTemplates, type AiModel, type Summary } from "@/api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

const MODEL_KEY = "whismur.summary.model";
const TEMPLATE_KEY = "whismur.summary.template";

function remembered(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage unavailable; the choice just isn't remembered.
  }
}

const modelKey = (model: AiModel) => `${model.provider}/${model.id}`;

function ModelPicker({ models, value, onChange }: { models: AiModel[]; value: string; onChange: (key: string) => void }) {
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

export function NewSummaryDialog({
  taskId,
  onOpenChange,
  onCreated,
}: {
  taskId: string;
  onOpenChange: (open: boolean) => void;
  onCreated: (summary: Summary) => void;
}) {
  const templates = useQuery({ queryKey: ["ai-templates"], queryFn: listTemplates });
  const models = useQuery({ queryKey: ["ai-models"], queryFn: listAiModels });
  const [templateId, setTemplateId] = useState(() => remembered(TEMPLATE_KEY));
  const [model, setModel] = useState(() => remembered(MODEL_KEY));

  const template = templates.data?.find((t) => t.id === templateId) ?? templates.data?.[0];
  const selectedModel =
    models.data?.find((m) => modelKey(m) === model) ?? (models.data?.length === 1 ? models.data[0] : undefined);

  const create = useMutation({
    mutationFn: () => createSummary(taskId, { template_id: template!.id, provider: selectedModel!.provider, model: selectedModel!.id }),
    onSuccess: (summary) => {
      remember(TEMPLATE_KEY, template!.id);
      remember(MODEL_KEY, modelKey(selectedModel!));
      onCreated(summary);
      onOpenChange(false);
    },
    onError: (err: unknown) => toast.error(err instanceof ApiError ? err.message : "Could not start the summary"),
  });

  const loading = templates.isLoading || models.isLoading;

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New summary</DialogTitle>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" /> Loading…
          </div>
        ) : !models.data?.length ? (
          <p className="py-4 text-sm text-muted-foreground">
            No AI provider is connected yet.{" "}
            <Link to="/ai" className="underline">
              Connect one
            </Link>{" "}
            to write summaries.
          </p>
        ) : (
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="summary-template">Template</Label>
              <Select value={template?.id} onValueChange={setTemplateId}>
                <SelectTrigger id="summary-template">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {templates.data?.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Model</Label>
              <ModelPicker models={models.data} value={selectedModel ? modelKey(selectedModel) : ""} onChange={setModel} />
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={!template || !selectedModel || create.isPending} onClick={() => create.mutate()}>
            {create.isPending ? <Loader2 className="animate-spin" /> : null}
            Summarize
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
