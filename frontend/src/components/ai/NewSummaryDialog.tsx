import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";

import { ApiError, createSummary, listAiModels, listTemplates, type Summary } from "@/api";
import { ModelPicker, modelKey, remember, remembered } from "@/components/ai/ModelPicker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const MODEL_KEY = "whismur.summary.model";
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
