import { lazy, Suspense, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Copy, Download, Loader2, MoreHorizontal, Network, Plus, Square, Trash2 } from "lucide-react";

import {
  ApiError,
  cancelMindmap,
  createMindmap,
  deleteMindmap,
  listAiModels,
  listMindmaps,
  type Mindmap,
  type MindmapNode,
  type Segment,
  type Task,
} from "@/api";
import { ModelPicker, modelKey, remember, remembered } from "@/components/ai/ModelPicker";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatTimestamp } from "@/lib/format";

const MindmapView = lazy(() => import("@/components/ai/MindmapView"));

const MODEL_KEY = "whismur.mindmap.model";

const errorToast = (fallback: string) => (err: unknown) => toast.error(err instanceof ApiError ? err.message : fallback);

function outline(root: MindmapNode): string {
  const lines = [`# ${root.label}`, ""];
  const walk = (node: MindmapNode, depth: number) => {
    const time = node.time != null ? ` [${formatTimestamp(node.time)}]` : "";
    lines.push(`${"  ".repeat(depth)}- ${node.label}${time}`);
    node.children.forEach((child) => walk(child, depth + 1));
  };
  root.children.forEach((child) => walk(child, 0));
  return lines.join("\n") + "\n";
}

function label(mindmap: Mindmap): string {
  const when = new Date(mindmap.created_at).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });
  return `${mindmap.root?.label ?? "Mind map"} · ${mindmap.model} · ${when}`;
}

function NewMindmapDialog({
  taskId,
  onOpenChange,
  onCreated,
}: {
  taskId: string;
  onOpenChange: (open: boolean) => void;
  onCreated: (mindmap: Mindmap) => void;
}) {
  const models = useQuery({ queryKey: ["ai-models"], queryFn: listAiModels });
  const [model, setModel] = useState(() => remembered(MODEL_KEY) ?? remembered("whismur.summary.model"));
  const selected = models.data?.find((m) => modelKey(m) === model) ?? (models.data?.length === 1 ? models.data[0] : undefined);

  const create = useMutation({
    mutationFn: () => createMindmap(taskId, { provider: selected!.provider, model: selected!.id }),
    onSuccess: (mindmap) => {
      remember(MODEL_KEY, modelKey(selected!));
      onCreated(mindmap);
      onOpenChange(false);
    },
    onError: errorToast("Could not start the mind map"),
  });

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New mind map</DialogTitle>
        </DialogHeader>
        {models.isLoading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" /> Loading…
          </div>
        ) : !models.data?.length ? (
          <p className="py-4 text-sm text-muted-foreground">
            No AI provider is connected yet.{" "}
            <Link to="/ai" className="underline">
              Connect one
            </Link>{" "}
            to draw mind maps.
          </p>
        ) : (
          <ModelPicker models={models.data} value={selected ? modelKey(selected) : ""} onChange={setModel} />
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={!selected || create.isPending} onClick={() => create.mutate()}>
            {create.isPending ? <Loader2 className="animate-spin" /> : null}
            Create
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function MindmapActions({ mindmap, task }: { mindmap: Mindmap; task: Task }) {
  const [deleting, setDeleting] = useState(false);
  const remove = useMutation({ mutationFn: () => deleteMindmap(mindmap.id), onError: errorToast("Delete failed") });
  const text = mindmap.status === "completed" && mindmap.root ? outline(mindmap.root) : null;

  function download() {
    const url = URL.createObjectURL(new Blob([text!], { type: "text/markdown" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${task.title} - Mind map.md`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="Mind map actions">
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {text ? (
            <>
              <DropdownMenuItem
                onSelect={() =>
                  void navigator.clipboard?.writeText(text).then(
                    () => toast.success("Outline copied"),
                    () => toast.error("Copy failed"),
                  )
                }
              >
                <Copy /> Copy as outline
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
        title="Delete this mind map?"
        confirmLabel="Delete"
        onConfirm={() => remove.mutate()}
      />
    </>
  );
}

const spinner = (text: string) => (
  <div className="flex items-center justify-center gap-2 py-10 text-muted-foreground">
    <Loader2 className="h-5 w-5 animate-spin" /> {text}
  </div>
);

export function MindmapPanel({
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
  const { data: mindmaps = [], isLoading, isError } = useQuery({
    queryKey: ["mindmaps", task.id],
    queryFn: () => listMindmaps(task.id),
  });
  const [creating, setCreating] = useState(false);
  const cancel = useMutation({ mutationFn: (id: string) => cancelMindmap(id), onError: errorToast("Cancel failed") });

  const mindmap = mindmaps.find((m) => m.id === selectedId) ?? mindmaps[0];
  const dialog = creating ? <NewMindmapDialog taskId={task.id} onOpenChange={setCreating} onCreated={(m) => onSelect(m.id)} /> : null;

  if (isLoading) return spinner("Loading mind maps…");
  if (isError) return <p className="py-10 text-center text-sm text-destructive">Failed to load mind maps.</p>;

  if (!mindmap) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed py-12 text-center">
        <Network className="h-8 w-8 text-muted-foreground" />
        <p className="text-sm text-muted-foreground">Let an AI model read the transcript and draw a mind map.</p>
        <Button onClick={() => setCreating(true)}>
          <Network /> Create mind map
        </Button>
        {dialog}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        {mindmaps.length > 1 ? (
          <Select value={mindmap.id} onValueChange={onSelect}>
            <SelectTrigger className="min-w-0 flex-1" aria-label="Mind map">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {mindmaps.map((m) => (
                <SelectItem key={m.id} value={m.id}>
                  {label(m)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <p className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{mindmap.model}</p>
        )}
        <Button variant="outline" size="sm" onClick={() => setCreating(true)}>
          <Plus /> New
        </Button>
        <MindmapActions mindmap={mindmap} task={task} />
      </div>

      {mindmap.status === "running" ? (
        <div className="flex items-center gap-2 rounded-md bg-muted/60 px-3 py-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
          <span className="min-w-0 flex-1 truncate">{mindmap.activity ?? "Working"}…</span>
          <Button variant="ghost" size="sm" disabled={cancel.isPending} onClick={() => cancel.mutate(mindmap.id)}>
            <Square /> Stop
          </Button>
        </div>
      ) : null}
      {mindmap.status === "failed" ? (
        <p className="rounded-md border border-destructive/40 px-3 py-2 text-sm text-destructive">{mindmap.error ?? "The mind map failed."}</p>
      ) : null}
      {mindmap.status === "cancelled" ? <p className="text-sm text-muted-foreground">Stopped before it finished.</p> : null}

      {mindmap.root ? (
        <Suspense fallback={spinner("Loading…")}>
          <MindmapView root={mindmap.root} segments={segments} live={mindmap.status === "running"} onSeek={onSeek} />
        </Suspense>
      ) : null}
      {dialog}
    </div>
  );
}
