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
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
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
      <Badge variant="secondary" className="gap-1">
        <Zap className="h-3 w-3" />
        GPU: {data.device_count}× CUDA ({data.compute_type})
      </Badge>
    );
  }

  return (
    <Badge variant="destructive" className="gap-1">
      <Cpu className="h-3 w-3" /> No CUDA GPU available
    </Badge>
  );
}

function ModelRow({
  model,
  sharedAliases,
  dependentModels,
}: {
  model: ModelInfo;
  sharedAliases: string[];
  dependentModels: string[];
}) {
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
  const progressPercent =
    model.download_progress != null
      ? Math.round(model.download_progress * 100)
      : null;

  const deleteDescription = [
    "The model files will be removed from disk and must be re-downloaded to use again.",
    sharedAliases.length > 0
      ? `Also removes shared weights for: ${sharedAliases.join(", ")}.`
      : null,
    dependentModels.length > 0
      ? `Subtitles and speaker labels for ${dependentModels.join(", ")} will be unavailable until re-downloaded.`
      : null,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <Card className="flex flex-col">
      <CardHeader>
        <CardTitle>{model.name}</CardTitle>
        <CardDescription>{model.description}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <div className="flex flex-wrap gap-2">
          {model.recommended && <Badge>Recommended</Badge>}
          {model.is_default && <Badge variant="outline">Default</Badge>}
          {model.downloaded && <Badge variant="secondary">Downloaded</Badge>}
          <Badge variant="outline">
            {model.role === "alignment" ? "Word alignment" : model.role === "diarization" ? "Speaker detection" : model.timestamps ? "Timed segments" : "Coarse timing"}
          </Badge>
          <Badge variant="outline">{model.license}</Badge>
        </div>
        <p className="text-sm text-muted-foreground">{model.vram_estimate}</p>
        {model.alignment_model && (
          <p className="text-sm text-muted-foreground">
            Precise timestamps and speaker labels require {model.alignment_model}: {model.alignment_downloaded ? "ready" : "download below"}.
          </p>
        )}
        {model.role !== "diarization" && (
          <p className="text-xs text-muted-foreground">
            {model.languages.length ? model.languages.join(", ") : "Multilingual, including English and Mandarin"}
          </p>
        )}
        <a href={model.model_url} target="_blank" rel="noreferrer" className="text-sm underline">
          Model card and license
        </a>
        {!model.runtime_available && (
          <p className="text-sm text-muted-foreground">
            {model.role === "diarization" ? "Requires the CUDA sherpa-onnx wheel from the engine requirements." : "Requires the optional Transformers runtime. See the README setup instructions."}
          </p>
        )}
        {model.download_error && <p role="alert" className="text-sm text-destructive">{model.download_error}</p>}
        {downloading && progressPercent != null && (
          <div className="space-y-1">
            <Progress value={progressPercent} />
            <div className="text-right text-xs text-muted-foreground">
              {progressPercent}%
            </div>
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          {model.downloaded ? humanizeBytes(model.size_bytes) : "Not downloaded"}
        </p>
      </CardContent>
      <CardFooter className="mt-auto">
        <div className="shrink-0">
          {model.downloaded ? (
            <ConfirmDialog
              title={`Delete ${model.name}?`}
              description={deleteDescription}
              confirmLabel="Delete"
              onConfirm={() => deleteMutation.mutate()}
              trigger={
                <Button
                  variant="outline"
                  size="sm"
                  disabled={downloading || deleteMutation.isPending}
                >
                  <Trash2 /> Delete
                </Button>
              }
            />
          ) : downloading ? (
            <Button variant="outline" size="sm" disabled>
              <Loader2 className="animate-spin" />{" "}
              {progressPercent != null
                ? `Downloading… ${progressPercent}%`
                : "Downloading…"}
            </Button>
          ) : (
            <Button
              size="sm"
              disabled={!model.runtime_available}
              onClick={() => downloadMutation.mutate()}
            >
              <Download /> {model.download_error ? "Retry download" : "Download"}
            </Button>
          )}
        </div>
      </CardFooter>
    </Card>
  );
}

export default function ModelsPage() {
  useDocumentTitle("Models");
  const {
    data: models = [],
    isLoading,
    isError,
  } = useQuery({ queryKey: ["models"], queryFn: listModels, refetchInterval: (q) => q.state.data?.some((m) => m.downloading) ? 3000 : false });

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">Models</h1>
        <GpuStatus />
      </div>

      <p className="text-sm text-muted-foreground">
        For English and Mandarin, start with Qwen3-ASR plus its shared aligner for subtitles, or Whisper Turbo.
        Memory figures are planning estimates for one task at a time, not measured GPU requirements.
      </p>
      {isLoading ? (
        <div className="flex items-center justify-center gap-2 py-10 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" /> Loading models…
        </div>
      ) : isError ? (
        <div className="py-10 text-center text-sm text-destructive">
          Failed to load models.
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {models.map((m) => (
            <ModelRow
              key={m.name}
              model={m}
              sharedAliases={models
                .filter((other) => other.model_url === m.model_url && other.name !== m.name)
                .map((other) => other.name)}
              dependentModels={models
                .filter((other) => other.alignment_model === m.name)
                .map((other) => other.name)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
