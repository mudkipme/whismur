import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";

import { ApiError, createSummary, listTemplates, type Summary } from "@/api";
import { EffortSelect, ModelPicker, remember, remembered, useModelChoice } from "@/components/ai/ModelPicker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const TEMPLATE_KEY = "whismur.summary.template";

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
  const queryClient = useQueryClient();
  const models = useModelChoice();
  const [templateId, setTemplateId] = useState(() => remembered(TEMPLATE_KEY));

  const template = templates.data?.find((t) => t.id === templateId) ?? templates.data?.[0];

  const create = useMutation({
    mutationFn: () => createSummary(taskId, { template_id: template!.id, ...models.choice! }),
    onSuccess: (summary) => {
      remember(TEMPLATE_KEY, template!.id);
      void queryClient.invalidateQueries({ queryKey: ["ai-recent-models"] });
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
        ) : !models.models.length ? (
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
              <ModelPicker models={models.models} recent={models.recent} value={models.choice} onChange={models.setChoice} />
            </div>
            {models.model && models.model.thinking_levels.length > 1 ? (
              <div className="flex items-center justify-between gap-4">
                <Label htmlFor="summary-effort">Reasoning effort</Label>
                <EffortSelect model={models.model} value={models.choice} onChange={models.setChoice} id="summary-effort" className="w-40" />
              </div>
            ) : null}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={!template || !models.choice || create.isPending} onClick={() => create.mutate()}>
            {create.isPending ? <Loader2 className="animate-spin" /> : null}
            Summarize
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
