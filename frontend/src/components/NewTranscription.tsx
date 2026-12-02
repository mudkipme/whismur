import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  FileAudio,
  Link2,
  Loader2,
  Mic,
  Square,
  Upload,
} from "lucide-react";

import {
  ApiError,
  createTask,
  listModels,
  type ModelInfo,
  type OutputFormat,
  type SourceType,
} from "@/api";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectGroup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { formatDuration } from "@/lib/format";

const OUTPUT_FORMATS: OutputFormat[] = ["srt", "vtt", "txt"];

const RECORDING_EXT: Record<string, string> = {
  "audio/webm": ".webm",
  "audio/ogg": ".ogg",
  "audio/mp4": ".m4a",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav",
};

function recordingFileName(mimeType: string): string {
  const base = mimeType.split(";")[0].trim().toLowerCase();
  return `recording${RECORDING_EXT[base] ?? ".webm"}`;
}

function useModels() {
  return useQuery({ queryKey: ["models"], queryFn: listModels });
}

export function NewTranscription() {
  const queryClient = useQueryClient();
  const { data: models = [] } = useModels();

  const [tab, setTab] = useState<SourceType>("upload");
  const [model, setModel] = useState<string>("");
  const [language, setLanguage] = useState("auto");
  const [outputFormat, setOutputFormat] = useState<OutputFormat>("srt");
  const [speakerLabelsEnabled, setSpeakerLabelsEnabled] = useState(false);

  // Upload
  const [file, setFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // URL
  const [url, setUrl] = useState("");

  // Microphone
  const [recording, setRecording] = useState(false);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);

  const transcriptionModels = models.filter((m) => m.role === "transcription");
  const downloaded = transcriptionModels.filter((m) => m.downloaded && m.runtime_available);

  useEffect(() => {
    if (!model && downloaded.length > 0) {
      setModel((downloaded.find((m) => m.is_default) ?? downloaded[0]).name);
    }
  }, [downloaded, model]);

  const selectedModelInfo: ModelInfo | undefined = models.find(
    (m) => m.name === model,
  );
  const needsDownload = Boolean(model) && (!selectedModelInfo?.downloaded || !selectedModelInfo.runtime_available);
  const availableFormats = OUTPUT_FORMATS.filter((format) => selectedModelInfo?.output_formats.includes(format) ?? true);
  const supportsHint = selectedModelInfo?.supports_language_hint ?? true;
  const supportsSpeakerLabels = selectedModelInfo?.output_formats.includes("srt");
  const speakerLabels = Boolean(supportsSpeakerLabels && speakerLabelsEnabled);
  const needsAlignment = (outputFormat !== "txt" || speakerLabels) && selectedModelInfo?.alignment_model;
  const needsAligner = needsAlignment && !selectedModelInfo.alignment_downloaded;
  const speakerModels = models.filter((m) => m.role === "diarization");
  const needsSpeakerModels = speakerLabels && (
    speakerModels.length === 0 || speakerModels.some((m) => !m.downloaded || !m.runtime_available)
  );

  useEffect(() => {
    if (selectedModelInfo && !selectedModelInfo.output_formats.includes(outputFormat)) {
      setOutputFormat(selectedModelInfo.output_formats[0]);
    }
    if (!supportsHint || (language !== "auto" && selectedModelInfo?.languages.length && !selectedModelInfo.languages.includes(language))) {
      setLanguage("auto");
    }
  }, [selectedModelInfo, outputFormat, supportsHint, language]);

  const mutation = useMutation({
    mutationFn: createTask,
    onSuccess: () => {
      toast.success("Transcription queued");
      resetInputs();
      queryClient.invalidateQueries({ queryKey: ["tasks"] });
    },
    onError: (err: unknown) => {
      const message =
        err instanceof ApiError ? err.message : "Failed to create task";
      toast.error(message);
    },
  });

  function resetInputs() {
    setFile(null);
    setUrl("");
    setRecordedBlob(null);
    setElapsed(0);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  // --- Microphone recording ----------------------------------------------
  async function startRecording() {
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
      });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, {
          type: recorder.mimeType || "audio/webm",
        });
        setRecordedBlob(blob);
        stream?.getTracks().forEach((t) => t.stop());
      };
      mediaRecorderRef.current = recorder;
      setRecordedBlob(null);
      setElapsed(0);
      recorder.start();
      setRecording(true);
      timerRef.current = window.setInterval(
        () => setElapsed((s) => s + 1),
        1000,
      );
    } catch {
      stream?.getTracks().forEach((t) => t.stop());
      toast.error("Could not access microphone");
    }
  }

  function stopRecording() {
    mediaRecorderRef.current?.stop();
    setRecording(false);
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      const recorder = mediaRecorderRef.current;
      if (recorder) {
        recorder.onstop = () => {
          recorder.stream.getTracks().forEach((t) => t.stop());
        };
        if (recorder.state === "recording") {
          recorder.stop();
        }
      }
    };
  }, []);

  // --- Submit -------------------------------------------------------------
  const canSubmit = (() => {
    if (!model || needsDownload || needsAligner || needsSpeakerModels || mutation.isPending) return false;
    if (tab === "upload") return Boolean(file);
    if (tab === "url") return url.trim().length > 0;
    if (tab === "microphone") return Boolean(recordedBlob);
    return false;
  })();

  function handleSubmit() {
    const options = {
      model,
      output_format: outputFormat,
      speaker_labels: speakerLabels,
      language: language === "auto" ? undefined : language,
    };
    if (tab === "upload" && file) {
      mutation.mutate({
        ...options,
        source_type: "upload",
        file,
        fileName: file.name,
      });
    } else if (tab === "url") {
      mutation.mutate({
        ...options,
        source_type: "url",
        url: url.trim(),
      });
    } else if (tab === "microphone" && recordedBlob) {
      mutation.mutate({
        ...options,
        source_type: "microphone",
        file: recordedBlob,
        fileName: recordingFileName(recordedBlob.type),
      });
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">New transcription</CardTitle>
        <CardDescription>
          Upload a file, paste a URL, or record from your microphone.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <Tabs value={tab} onValueChange={(v) => setTab(v as SourceType)}>
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="upload" className="gap-2">
              <Upload className="h-4 w-4" /> Upload
            </TabsTrigger>
            <TabsTrigger value="url" className="gap-2">
              <Link2 className="h-4 w-4" /> URL
            </TabsTrigger>
            <TabsTrigger value="microphone" className="gap-2">
              <Mic className="h-4 w-4" /> Microphone
            </TabsTrigger>
          </TabsList>

          {/* Upload */}
          <TabsContent value="upload">
            <div
              role="button"
              tabIndex={0}
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  setDragOver(false);
                }
              }}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                const dropped = e.dataTransfer.files?.[0];
                if (dropped) setFile(dropped);
              }}
              className={cn(
                "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-8 text-center transition-colors",
                dragOver
                  ? "border-primary bg-accent"
                  : "border-input hover:border-primary/50",
              )}
            >
              <FileAudio className="h-8 w-8 text-muted-foreground" />
              {file ? (
                <span className="text-sm font-medium">{file.name}</span>
              ) : (
                <>
                  <span className="text-sm font-medium">
                    Drop an audio or video file here
                  </span>
                  <span className="text-xs text-muted-foreground">
                    or click to browse
                  </span>
                </>
              )}
              <input
                ref={fileInputRef}
                type="file"
                accept="audio/*,video/*"
                className="hidden"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
            </div>
          </TabsContent>

          {/* URL */}
          <TabsContent value="url" className="space-y-2">
            <Label htmlFor="source-url">Media URL</Label>
            <Input
              id="source-url"
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && canSubmit) handleSubmit();
              }}
              placeholder="https://... (any yt-dlp supported URL)"
            />
          </TabsContent>

          {/* Microphone */}
          <TabsContent value="microphone">
            <div className="flex flex-col items-center justify-center gap-3 rounded-lg border p-8">
              {recording ? (
                <Button
                  type="button"
                  variant="destructive"
                  onClick={stopRecording}
                >
                  <Square className="h-4 w-4" /> Stop
                </Button>
              ) : (
                <Button type="button" onClick={startRecording}>
                  <Mic className="h-4 w-4" /> Record
                </Button>
              )}
              <div className="font-mono text-2xl tabular-nums">
                {formatDuration(elapsed)}
              </div>
              {recording ? (
                <span className="flex items-center gap-2 text-xs text-destructive">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-destructive" />
                  Recording…
                </span>
              ) : recordedBlob ? (
                <span className="text-xs text-muted-foreground">
                  Recording ready to transcribe
                </span>
              ) : (
                <span className="text-xs text-muted-foreground">
                  Press record to capture audio
                </span>
              )}
            </div>
          </TabsContent>
        </Tabs>

        {/* Shared controls */}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="model">Model</Label>
            <Select value={model} onValueChange={setModel}>
              <SelectTrigger id="model">
                <SelectValue placeholder="Select a model" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {transcriptionModels.map((m) => (
                    <SelectItem
                      key={m.name}
                      value={m.name}
                      disabled={!m.downloaded || !m.runtime_available}
                    >
                      {m.name}
                      {!m.runtime_available ? " (runtime required)" : m.downloaded ? "" : " (not downloaded)"}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            {downloaded.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No ready models yet.{" "}
                <Link to="/models" className="underline">
                  Download one
                </Link>
                .
              </p>
            ) : needsDownload ? (
              <p className="text-xs text-destructive">
                That model needs a download or its optional runtime.{" "}
                <Link to="/models" className="underline">
                  Manage models
                </Link>
                .
              </p>
            ) : null}
          </div>

          <div className="space-y-2">
            <Label htmlFor="output-format">Output format</Label>
            <Select
              value={outputFormat}
              onValueChange={(v) => setOutputFormat(v as OutputFormat)}
            >
              <SelectTrigger id="output-format">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {availableFormats.map((f) => (
                    <SelectItem key={f} value={f}>
                      {f.toUpperCase()}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            {needsAligner && (
              <p className="text-xs text-muted-foreground">
                Download {selectedModelInfo?.alignment_model} from{" "}
                <Link to="/models" className="underline">Models</Link> for {speakerLabels ? "speaker labels" : "subtitles"}.
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="language">Language</Label>
          <Select value={language} onValueChange={setLanguage} disabled={!supportsHint}>
            <SelectTrigger id="language"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="auto">Auto-detect</SelectItem>
                {[["en", "English"], ["zh", "Chinese (Mandarin)"]].map(([code, label]) => (
                  <SelectItem key={code} value={code} disabled={Boolean(selectedModelInfo?.languages.length && !selectedModelInfo.languages.includes(code))}>
                    {label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          {selectedModelInfo && <p className="text-xs text-muted-foreground">{selectedModelInfo.description}</p>}
          {needsAlignment && (
            <p className="text-xs text-muted-foreground">
              Alignment uses a second pass. Supported languages: {selectedModelInfo?.timestamp_languages.join(", ")}.
            </p>
          )}
          {selectedModelInfo?.output_formats.length === 1 && (
            <p className="text-xs text-muted-foreground">This model exports text only. Choose Whisper, Qwen (with aligner), or Parakeet for timed subtitles.</p>
          )}
        </div>

        {supportsSpeakerLabels && (
          <div className="flex flex-col gap-2">
            <Label className="flex items-center gap-2">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={speakerLabelsEnabled}
                onChange={(event) => setSpeakerLabelsEnabled(event.target.checked)}
              />
              Add speaker labels
            </Label>
            {needsSpeakerModels && (
              <p className="text-xs text-muted-foreground">
                Download the speaker detection models in <Link to="/models" className="underline">Models</Link>.
              </p>
            )}
          </div>
        )}

        <Button
          className="w-full"
          disabled={!canSubmit}
          onClick={handleSubmit}
        >
          {mutation.isPending ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" /> Submitting…
            </>
          ) : (
            "Start transcription"
          )}
        </Button>
      </CardContent>
    </Card>
  );
}
