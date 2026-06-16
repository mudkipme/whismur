import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Cpu, Download, Loader2, Trash2, Zap } from "lucide-react";

import {
  ApiError,
  deleteModel,
  downloadModel,
  getGpuInfo,
  listModels,
  type ModelInfo,
} from "@/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { humanizeBytes } from "@/lib/format";

function GpuStatus() {
  const { data, isLoading } = useQuery({
    queryKey: ["gpu"],
    queryFn: getGpuInfo,
  });

  if (isLoading) {
    return (
      <Badge variant="secondary" className="gap-1">
        <Loader2 className="h-3 w-3 animate-spin" /> Checking GPU…
      </Badge>
    );
  }

  if (data?.available) {
    return (
      <Badge className="gap-1 bg-emerald-600 text-white hover:bg-emerald-600/90">
        <Zap className="h-3 w-3" />
        GPU: {data.device_count}× CUDA ({data.compute_type})
      </Badge>
    );
  }

  return (
    <Badge variant="destructive" className="gap-1">
      <Cpu className="h-3 w-3" /> No GPU (CPU only)
    </Badge>
  );
}

function ModelRow({ model }: { model: ModelInfo }) {
  const queryClient = useQueryClient();

  const downloadMutation = useMutation({
    mutationFn: () => downloadModel(model.name),
    onSuccess: (res) => {
      toast.success(res.message ?? "Download started");
      queryClient.invalidateQueries({ queryKey: ["models"] });
    },
    onError: (err: unknown) =>
      toast.error(err instanceof ApiError ? err.message : "Download failed"),
  });

  const deleteMutation = useMutation({
    mutationFn: () => deleteModel(model.name),
    onSuccess: (res) => {
      toast.success(res.message ?? "Model deleted");
      queryClient.invalidateQueries({ queryKey: ["models"] });
    },
    onError: (err: unknown) =>
      toast.error(err instanceof ApiError ? err.message : "Delete failed"),
  });

  const downloading = model.downloading || downloadMutation.isPending;

  return (
    <Card>
      <CardContent className="flex items-center justify-between gap-3 p-4">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2">
            <span className="font-medium">{model.name}</span>
            {model.downloaded ? (
              <Badge variant="secondary">downloaded</Badge>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">
            {model.downloaded
              ? humanizeBytes(model.size_bytes)
              : "Not downloaded"}
          </p>
        </div>

        <div className="shrink-0">
          {model.downloaded ? (
            <ConfirmDialog
              title={`Delete ${model.name}?`}
              description="The model files will be removed from disk and must be re-downloaded to use again."
              confirmLabel="Delete"
              onConfirm={() => deleteMutation.mutate()}
              trigger={
                <Button
                  variant="outline"
                  size="sm"
                  disabled={downloading || deleteMutation.isPending}
                >
                  <Trash2 className="h-4 w-4" /> Delete
                </Button>
              }
            />
          ) : downloading ? (
            <Button variant="outline" size="sm" disabled>
              <Loader2 className="h-4 w-4 animate-spin" /> Downloading…
            </Button>
          ) : (
            <Button
              size="sm"
              onClick={() => downloadMutation.mutate()}
            >
              <Download className="h-4 w-4" /> Download
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

export default function ModelsPage() {
  const {
    data: models = [],
    isLoading,
    isError,
  } = useQuery({ queryKey: ["models"], queryFn: listModels });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">Models</h2>
        <GpuStatus />
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center gap-2 py-10 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" /> Loading models…
        </div>
      ) : isError ? (
        <div className="py-10 text-center text-sm text-destructive">
          Failed to load models.
        </div>
      ) : (
        <div className="space-y-3">
          {models.map((m) => (
            <ModelRow key={m.name} model={m} />
          ))}
        </div>
      )}
    </div>
  );
}
