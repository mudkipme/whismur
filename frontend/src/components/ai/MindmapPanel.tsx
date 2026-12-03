import { lazy, Suspense, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { ChevronDown, ChevronRight, Copy, Download, ImageDown, ListTree, Loader2, MoreHorizontal, Network, Plus, Square, Trash2 } from "lucide-react";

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
import { type PassageRef, SourcePassageDialog } from "@/components/ai/SummaryMarkdown";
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
import { renderMindmapSvg } from "@/lib/mindmap-svg";
import { cn } from "@/lib/utils";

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

  function download(content: string, mimeType: string, extension: string) {
    const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${task.title} - Mind map.${extension}`;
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
          {text && mindmap.root ? (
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
              <DropdownMenuItem onSelect={() => download(text, "text/markdown", "md")}>
                <Download /> Download .md
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => download(renderMindmapSvg(mindmap.root!), "image/svg+xml", "svg")}>
                <ImageDown /> Download .svg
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

function MindmapOutline({
  root,
  segments,
  onSeek,
}: {
  root: MindmapNode;
  segments: Segment[];
  onSeek: (time: number) => void;
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [evidence, setEvidence] = useState<{ title: string; passages: PassageRef[] } | null>(null);

  function toggle(id: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function inspect(node: MindmapNode) {
    const indexes = (node.segments ?? []).filter((index) => segments[index]);
    if (indexes.length > 0) {
      setEvidence({
        title: node.label,
        passages: indexes.map((index) => ({ index, segment: segments[index]! })),
      });
    } else if (node.time != null) {
      onSeek(node.time);
    }
  }

  const renderNode = (node: MindmapNode, id: string, depth: number) => {
    const hasChildren = node.children.length > 0;
    const isCollapsed = collapsed.has(id);
    const sourceCount = (node.segments ?? []).filter((index) => segments[index]).length;
    const hasLink = sourceCount > 0 || node.time != null;

    return (
      <li key={id} className="space-y-1">
        <div className="flex items-start gap-1.5 rounded-md px-1.5 py-1 hover:bg-accent/50">
          {hasChildren ? (
            <button
              type="button"
              onClick={() => toggle(id)}
              aria-expanded={!isCollapsed}
              aria-label={`${isCollapsed ? "Expand" : "Collapse"} ${node.label}`}
              className="mt-0.5 shrink-0 rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              {isCollapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>
          ) : (
            <span className="mt-2 ml-2 mr-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-muted-foreground/50" aria-hidden="true" />
          )}
          <div className="min-w-0 flex-1 leading-relaxed">
            <span className={cn(depth === 1 ? "font-medium" : "text-sm")}>{node.label}</span>
            {hasLink && node.time != null ? (
              <button
                type="button"
                className="timestamp ml-2"
                aria-label={`Inspect sources for ${node.label} at ${formatTimestamp(node.time)}`}
                onClick={() => inspect(node)}
              >
                {sourceCount > 1 ? `${formatTimestamp(node.time)} · ${sourceCount}` : formatTimestamp(node.time)}
              </button>
            ) : null}
          </div>
        </div>
        {hasChildren && !isCollapsed ? (
          <ul className="ml-4 space-y-1 border-l pl-3">
            {node.children.map((child, index) => renderNode(child, `${id}.${index}`, depth + 1))}
          </ul>
        ) : null}
      </li>
    );
  };

  return (
    <div className="space-y-3 rounded-lg border bg-background p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{root.label}</h2>
        {collapsed.size > 0 ? (
          <Button variant="ghost" size="sm" onClick={() => setCollapsed(new Set())}>
            Expand all
          </Button>
        ) : null}
      </div>
      <ul aria-label="Mind map outline" className="space-y-1.5">
        {root.children.map((child, index) => renderNode(child, `0.${index}`, 1))}
      </ul>
      <SourcePassageDialog
        title={evidence?.title}
        passages={evidence?.passages ?? []}
        onClose={() => setEvidence(null)}
        onSeek={onSeek}
      />
    </div>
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
  const [viewMode, setViewMode] = useState<"map" | "outline">("map");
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
        <div role="group" aria-label="Mind map view" className="inline-flex rounded-md border p-0.5">
          <Button
            type="button"
            variant={viewMode === "map" ? "secondary" : "ghost"}
            size="sm"
            className="h-7 px-2.5 text-xs"
            aria-pressed={viewMode === "map"}
            onClick={() => setViewMode("map")}
          >
            <Network className="h-3.5 w-3.5" /> Map
          </Button>
          <Button
            type="button"
            variant={viewMode === "outline" ? "secondary" : "ghost"}
            size="sm"
            className="h-7 px-2.5 text-xs"
            aria-pressed={viewMode === "outline"}
            onClick={() => setViewMode("outline")}
          >
            <ListTree className="h-3.5 w-3.5" /> Outline
          </Button>
        </div>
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
        viewMode === "outline" ? (
          <MindmapOutline root={mindmap.root} segments={segments} onSeek={onSeek} />
        ) : (
          <Suspense fallback={spinner("Loading…")}>
            <MindmapView root={mindmap.root} segments={segments} live={mindmap.status === "running"} onSeek={onSeek} />
          </Suspense>
        )
      ) : null}
      {dialog}
    </div>
  );
}
