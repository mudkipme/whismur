import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Copy, Download, Loader2, MoreHorizontal, Plus, Sparkles, Square, Trash2 } from "lucide-react";

import { ApiError, cancelSummary, deleteSummary, listSummaries, type Segment, type Summary, type Task } from "@/api";
import { modelLabel } from "@/components/ai/ModelPicker";
import { NewSummaryDialog } from "@/components/ai/NewSummaryDialog";
import { stripCitationLinks, SummaryMarkdown } from "@/components/ai/SummaryMarkdown";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const errorToast = (fallback: string) => (err: unknown) => toast.error(err instanceof ApiError ? err.message : fallback);

function usageText(summary: Summary): string | null {
  if (!summary.usage) return null;
  const tokens = summary.usage.total_tokens;
  const count = tokens >= 1000 ? `${(tokens / 1000).toFixed(tokens >= 10_000 ? 0 : 1)}k tokens` : `${tokens} tokens`;
  return summary.usage.cost > 0 ? `${count} · $${summary.usage.cost.toFixed(summary.usage.cost < 0.01 ? 4 : 2)}` : count;
}

function label(summary: Summary): string {
  return `${summary.template_name} · ${modelLabel(summary.model, summary.thinking_level)} · ${new Date(summary.created_at).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })}`;
}

function SummaryActions({ summary, task }: { summary: Summary; task: Task }) {
  const [deleting, setDeleting] = useState(false);
  const remove = useMutation({ mutationFn: () => deleteSummary(summary.id), onError: errorToast("Delete failed") });

  function download() {
    const url = URL.createObjectURL(new Blob([stripCitationLinks(summary.content)], { type: "text/markdown" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${task.title} - ${summary.template_name}.md`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="Summary actions">
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {summary.status === "completed" ? (
            <>
              <DropdownMenuItem
                onSelect={() =>
                  void navigator.clipboard?.writeText(stripCitationLinks(summary.content)).then(
                    () => toast.success("Summary copied"),
                    () => toast.error("Copy failed"),
                  )
                }
              >
                <Copy /> Copy Markdown
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={download}>
                <Download /> Download .md
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          ) : null}
          <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setDeleting(true)}>
            <Trash2 /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete this summary?"
        confirmLabel="Delete"
        onConfirm={() => remove.mutate()}
      />
    </>
  );
}

export function SummaryPanel({
  task,
  segments,
  selectedId,
  onSelect,
  onSeek,
}: {
  task: Task;
  segments: Segment[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onSeek: (time: number) => void;
}) {
  const { data: summaries = [], isLoading, isError } = useQuery({
    queryKey: ["summaries", task.id],
    queryFn: () => listSummaries(task.id),
  });
  const [creating, setCreating] = useState(false);
  const cancel = useMutation({ mutationFn: (id: string) => cancelSummary(id), onError: errorToast("Cancel failed") });

  const summary = summaries.find((s) => s.id === selectedId) ?? summaries[0];
  const dialog = creating ? <NewSummaryDialog taskId={task.id} onOpenChange={setCreating} onCreated={(s) => onSelect(s.id)} /> : null;

  if (isLoading) {
    return (
      <div className="flex items-center justify-center gap-2 py-10 text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" /> Loading summaries…
      </div>
    );
  }
  if (isError) return <p className="py-10 text-center text-sm text-destructive">Failed to load summaries.</p>;

  if (!summary) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed py-12 text-center">
        <Sparkles className="h-8 w-8 text-muted-foreground" />
        <p className="text-sm text-muted-foreground">Let an AI model read the transcript and write a summary.</p>
        <Button onClick={() => setCreating(true)}>
          <Sparkles /> Summarize
        </Button>
        {dialog}
      </div>
    );
  }

  const usage = usageText(summary);
  const meta = [summary.template_name, modelLabel(summary.model, summary.thinking_level), usage].filter(Boolean).join(" · ");

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        {summaries.length > 1 ? (
          <Select value={summary.id} onValueChange={onSelect}>
            <SelectTrigger className="min-w-0 flex-1" aria-label="Summary">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {summaries.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {label(s)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <p className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{meta}</p>
        )}
        <Button variant="outline" size="sm" onClick={() => setCreating(true)}>
          <Plus /> New
        </Button>
        <SummaryActions summary={summary} task={task} />
      </div>

      {summaries.length > 1 && usage ? <p className="text-xs text-muted-foreground">{usage}</p> : null}

      {summary.status === "running" ? (
        <div className="flex items-center gap-2 rounded-md bg-muted/60 px-3 py-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
          <span className="min-w-0 flex-1 truncate">{summary.activity ?? "Working"}…</span>
          <Button variant="ghost" size="sm" disabled={cancel.isPending} onClick={() => cancel.mutate(summary.id)}>
            <Square /> Stop
          </Button>
        </div>
      ) : null}
      {summary.status === "failed" ? (
        <p className="rounded-md border border-destructive/40 px-3 py-2 text-sm text-destructive">{summary.error ?? "The summary failed."}</p>
      ) : null}
      {summary.status === "cancelled" ? <p className="text-sm text-muted-foreground">Stopped before it finished.</p> : null}

      {summary.content ? <SummaryMarkdown content={summary.content} segments={segments} onSeek={onSeek} /> : null}
      {dialog}
    </div>
  );
}
