import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, FileAudio, FileText, MoreHorizontal, Pencil, Trash2 } from "lucide-react";

import {
  ApiError,
  audioDownloadUrl,
  deleteTask,
  EXPORT_FORMATS,
  exportUrl,
  renameTask,
  type Task,
} from "@/api";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";

const errorMessage = (fallback: string) => (err: unknown) =>
  toast.error(err instanceof ApiError ? err.message : fallback);

export function DownloadMenu({ task, iconOnly = false }: { task: Task; iconOnly?: boolean }) {
  const audio = audioDownloadUrl(task);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size={iconOnly ? "icon" : "sm"} aria-label="Download">
          <Download />
          {iconOnly ? null : <span className="hidden sm:inline">Download</span>}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {EXPORT_FORMATS.map((format) => (
          <DropdownMenuItem key={format} asChild>
            <a href={exportUrl(task.id, format)} download>
              <FileText /> {format.toUpperCase()}
            </a>
          </DropdownMenuItem>
        ))}
        {audio ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <a href={audio} download>
                <FileAudio /> Audio
              </a>
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function RenameDialog({
  task,
  open,
  onOpenChange,
}: {
  task: Task;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [title, setTitle] = useState(task.title);
  const mutation = useMutation({
    mutationFn: (value: string) => renameTask(task.id, value),
    onSuccess: () => onOpenChange(false),
    onError: errorMessage("Rename failed"),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const value = title.trim();
    if (value && value !== task.title) mutation.mutate(value);
    else onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Rename transcription</DialogTitle>
          </DialogHeader>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={500} autoFocus aria-label="Title" />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!title.trim() || mutation.isPending}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ManageMenu({ task, onDeleted }: { task: Task; onDeleted?: () => void }) {
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const deletion = useMutation({
    mutationFn: () => deleteTask(task.id),
    onSuccess: () => {
      toast.success(`Deleted "${task.title}"`);
      onDeleted?.();
    },
    onError: errorMessage("Delete failed"),
  });

  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="More actions">
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setRenaming(true)}>
            <Pencil /> Rename
          </DropdownMenuItem>
          <DropdownMenuItem
            className="text-destructive focus:text-destructive"
            onSelect={() => setDeleting(true)}
            disabled={deletion.isPending}
          >
            <Trash2 /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {renaming ? <RenameDialog task={task} open onOpenChange={setRenaming} /> : null}
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete transcription?"
        description={`"${task.title}" and its audio will be permanently removed.`}
        confirmLabel="Delete"
        onConfirm={() => deletion.mutate()}
      />
    </>
  );
}
