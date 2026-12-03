import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Loader2 } from "lucide-react";

import { getTranscript, type Segment } from "@/api";
import { ChatPanel } from "@/components/ai/ChatPanel";
import { MindmapPanel } from "@/components/ai/MindmapPanel";
import { SummaryPanel } from "@/components/ai/SummaryPanel";
import { DownloadMenu, ManageMenu } from "@/components/TranscriptionMenus";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useTasks } from "@/hooks/useTasks";
import { formatDuration, formatTimestamp } from "@/lib/format";
import { cn } from "@/lib/utils";

const SPEAKER_COLORS = [
  "text-sky-600 dark:text-sky-400",
  "text-amber-600 dark:text-amber-400",
  "text-emerald-600 dark:text-emerald-400",
  "text-rose-600 dark:text-rose-400",
  "text-violet-600 dark:text-violet-400",
  "text-teal-600 dark:text-teal-400",
];

/** Index of the last segment starting at or before `time`, or -1. */
function segmentAt(segments: Segment[], time: number): number {
  let low = 0;
  let high = segments.length - 1;
  let found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (segments[mid].start <= time) {
      found = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return found;
}

const SegmentRow = memo(function SegmentRow({
  segment,
  showSpeaker,
  speakerColor,
  active,
  onSeek,
  rowRef,
}: {
  segment: Segment;
  showSpeaker: boolean;
  speakerColor?: string;
  active: boolean;
  onSeek: (time: number) => void;
  rowRef: (element: HTMLDivElement | null) => void;
}) {
  return (
    <div
      ref={rowRef}
      onClick={() => {
        if (!window.getSelection()?.toString()) onSeek(segment.start);
      }}
      className={cn(
        "flex cursor-pointer gap-3 rounded-md px-2 py-1.5 transition-colors hover:bg-accent/60",
        active && "bg-accent hover:bg-accent",
        showSpeaker && "mt-3",
      )}
    >
      <button
        type="button"
        className="w-16 shrink-0 pt-0.5 text-right font-mono text-xs tabular-nums text-muted-foreground hover:text-foreground"
        aria-label={`Play from ${formatTimestamp(segment.start)}`}
      >
        {formatTimestamp(segment.start)}
      </button>
      <div className="min-w-0 flex-1">
        {showSpeaker ? <div className={cn("text-xs font-semibold", speakerColor)}>{segment.speaker}</div> : null}
        <p className="leading-relaxed">{segment.text}</p>
      </div>
    </div>
  );
});

export default function TranscriptionPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = ["summary", "mindmap", "ask"].find((name) => name === params.get("tab")) ?? "transcript";
  const selectSummary = useCallback(
    (summary: string) => setParams({ tab: "summary", summary }, { replace: true }),
    [setParams],
  );
  const selectMindmap = useCallback(
    (mindmap: string) => setParams({ tab: "mindmap", mindmap }, { replace: true }),
    [setParams],
  );
  const selectChat = useCallback(
    (chat: string | null) => setParams(chat ? { tab: "ask", chat } : { tab: "ask" }, { replace: true }),
    [setParams],
  );
  const { data: tasks, isLoading } = useTasks();
  const task = tasks?.find((t) => t.id === id);
  const completed = task?.status === "completed";
  useDocumentTitle(task?.title ?? "Transcriptions");
  const transcript = useQuery({
    queryKey: ["transcript", id],
    queryFn: () => getTranscript(id),
    enabled: completed,
    staleTime: Infinity,
  });
  const segments = useMemo(() => transcript.data ?? [], [transcript.data]);

  const speakerColors = useMemo(() => {
    const colors = new Map<string, string>();
    for (const { speaker } of segments) {
      if (speaker && !colors.has(speaker)) colors.set(speaker, SPEAKER_COLORS[colors.size % SPEAKER_COLORS.length]);
    }
    return colors;
  }, [segments]);

  const audioRef = useRef<HTMLAudioElement>(null);
  const playerRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [active, setActive] = useState(-1);
  const previousActive = useRef(-1);

  const seek = useCallback((time: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = time;
    void audio.play().catch(() => undefined);
  }, []);

  const rowRefCallbacks = useMemo(
    () => segments.map((_, index) => (element: HTMLDivElement | null) => {
      rowRefs.current[index] = element;
    }),
    [segments],
  );

  // Follow playback only while the previously active line was on screen,
  // so reading elsewhere in the transcript is never interrupted.
  useEffect(() => {
    const previous = rowRefs.current[previousActive.current];
    previousActive.current = active;
    const current = rowRefs.current[active];
    if (!current || audioRef.current?.paused) return;
    const top = playerRef.current?.getBoundingClientRect().bottom ?? 0;
    const visible = (element: HTMLElement) => {
      const rect = element.getBoundingClientRect();
      return rect.bottom > top && rect.top < window.innerHeight;
    };
    if (previous && !visible(previous)) return;
    const rect = current.getBoundingClientRect();
    if (rect.top < top || rect.bottom > window.innerHeight) {
      current.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }, [active]);

  if (isLoading) {
    return (
      <div className="flex items-center justify-center gap-2 py-10 text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" /> Loading…
      </div>
    );
  }

  if (!task || !completed) {
    return (
      <div className="space-y-2 py-10 text-center">
        <p className="text-sm text-muted-foreground">
          {task ? `This transcription is ${task.status}.` : "Transcription not found."}
        </p>
        <Link to={task ? "/" : "/transcriptions"} className="text-sm underline">
          {task ? "View tasks" : "Back to transcriptions"}
        </Link>
      </div>
    );
  }

  const meta = [
    formatDuration(task.duration),
    task.language
      ? task.language + (task.language_probability != null ? ` (${Math.round(task.language_probability * 100)}%)` : "")
      : null,
    task.model,
    speakerColors.size ? `${speakerColors.size} speaker${speakerColors.size === 1 ? "" : "s"}` : null,
    new Date(task.created_at).toLocaleString(),
  ].filter(Boolean);

  return (
    <div className="space-y-4">
      <Link to="/transcriptions" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Transcriptions
      </Link>

      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h1 className="break-words text-xl font-semibold">{task.title}</h1>
          <p className="text-xs text-muted-foreground">{meta.join(" · ")}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <DownloadMenu task={task} />
          <ManageMenu task={task} onDeleted={() => navigate("/transcriptions", { replace: true })} />
        </div>
      </div>

      <div ref={playerRef} className="sticky top-14 z-30 -mx-4 border-b bg-background/95 px-4 py-2 backdrop-blur">
        {task.audio_url ? (
          <audio
            ref={audioRef}
            src={task.audio_url}
            controls
            preload="metadata"
            className="w-full"
            onTimeUpdate={(e) => setActive(segmentAt(segments, e.currentTarget.currentTime))}
            onSeeked={(e) => setActive(segmentAt(segments, e.currentTarget.currentTime))}
          />
        ) : (
          <p className="py-2 text-sm text-muted-foreground">Audio is not available.</p>
        )}
      </div>

      <Tabs
        value={tab}
        onValueChange={(value) => setParams(value === "transcript" ? {} : { tab: value }, { replace: true })}
      >
        <TabsList className="grid w-full grid-cols-4 sm:inline-flex sm:w-auto">
          <TabsTrigger value="transcript">Transcript</TabsTrigger>
          <TabsTrigger value="summary">Summary</TabsTrigger>
          <TabsTrigger value="mindmap">Mind map</TabsTrigger>
          <TabsTrigger value="ask">Ask AI</TabsTrigger>
        </TabsList>
        <TabsContent value="transcript" className="mt-4">
          {transcript.isLoading ? (
            <div className="flex items-center justify-center gap-2 py-10 text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin" /> Loading transcript…
            </div>
          ) : transcript.isError ? (
            <p className="py-10 text-center text-sm text-destructive">Failed to load the transcript.</p>
          ) : segments.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">No speech was recognized.</p>
          ) : (
            <div className="-mx-2">
              {segments.map((segment, index) => (
                <SegmentRow
                  key={index}
                  segment={segment}
                  showSpeaker={Boolean(segment.speaker) && segment.speaker !== segments[index - 1]?.speaker}
                  speakerColor={segment.speaker ? speakerColors.get(segment.speaker) : undefined}
                  active={index === active}
                  onSeek={seek}
                  rowRef={rowRefCallbacks[index]}
                />
              ))}
            </div>
          )}
        </TabsContent>
        <TabsContent value="summary" className="mt-4">
          <SummaryPanel task={task} segments={segments} selectedId={params.get("summary")} onSelect={selectSummary} onSeek={seek} />
        </TabsContent>
        <TabsContent value="mindmap" className="mt-4">
          <MindmapPanel task={task} segments={segments} selectedId={params.get("mindmap")} onSelect={selectMindmap} onSeek={seek} />
        </TabsContent>
        <TabsContent value="ask" className="mt-4">
          <ChatPanel task={task} segments={segments} selectedId={params.get("chat")} onSelect={selectChat} onSeek={seek} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
