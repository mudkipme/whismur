import { memo, useMemo, useState } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Play } from "lucide-react";

import type { Segment } from "@/api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatTimestamp } from "@/lib/format";

const TIME = String.raw`(?:\d+:)?\d{1,2}:\d{2}`;
const CITATION = new RegExp(String.raw`\[(${TIME})(\s*[–—-]\s*${TIME})?\](?!\()`, "g");

function seconds(timestamp: string): number {
  return timestamp.split(":").reduce((total, part) => total * 60 + Number(part), 0);
}

/** Convert verified internal citation links `[2:48](#s=42)` into plain `[2:48]` for export/copy. */
export function stripCitationLinks(content: string): string {
  return content.replace(/\[([^\]]+)\]\(#s=\d+\)/g, "[$1]");
}

export interface PassageRef {
  index: number;
  segment: Segment;
}

export function SourcePassageDialog({
  title,
  passages,
  onClose,
  onSeek,
}: {
  title?: string;
  passages: PassageRef[];
  onClose: () => void;
  onSeek: (time: number) => void;
}) {
  return (
    <Dialog open={passages.length > 0} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title || (passages.length === 1 ? "Source passage" : "Source passages")}</DialogTitle>
        </DialogHeader>
        <div className="max-h-[60vh] space-y-3 overflow-y-auto">
          {passages.map(({ index, segment }) => (
            <div key={index} className="space-y-2 rounded-md border p-3">
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <div className="flex items-center gap-2">
                  <span className="font-mono tabular-nums">
                    {formatTimestamp(segment.start)}–{formatTimestamp(segment.end)}
                  </span>
                  {segment.speaker ? <span className="font-medium text-foreground">{segment.speaker}</span> : null}
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs"
                  onClick={() => {
                    onSeek(segment.start);
                    onClose();
                  }}
                >
                  <Play className="h-3 w-3" /> Play
                </Button>
              </div>
              <p className="text-sm leading-relaxed">{segment.text}</p>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Renders a summary or chat answer; verified `#s=` citations inspect the passage and legacy `[4:05]` citations seek directly. */
export const SummaryMarkdown = memo(function SummaryMarkdown({
  content,
  segments,
  onSeek,
}: {
  content: string;
  segments?: Segment[];
  onSeek: (time: number) => void;
}) {
  const [selected, setSelected] = useState<PassageRef[]>([]);

  const source = useMemo(
    () => content.replace(CITATION, (_, start: string, end = "") => `[${start}${end}](#t=${seconds(start)})`),
    [content],
  );
  const components = useMemo<Components>(
    () => ({
      a: ({ href, children }) => {
        if (href?.startsWith("#s=")) {
          const index = Number(href.slice(3));
          const segment = Number.isInteger(index) ? segments?.[index] : undefined;
          const tooltip = segment ? `${segment.speaker ? `${segment.speaker}: ` : ""}${segment.text}` : undefined;
          return (
            <button
              type="button"
              className="timestamp"
              title={tooltip}
              onClick={() => {
                if (segment) setSelected([{ index, segment }]);
              }}
            >
              {children}
            </button>
          );
        }
        if (href?.startsWith("#t=")) {
          return (
            <button type="button" className="timestamp" onClick={() => onSeek(Number(href.slice(3)))}>
              {children}
            </button>
          );
        }
        return (
          <a href={href} target="_blank" rel="noreferrer">
            {children}
          </a>
        );
      },
    }),
    [onSeek, segments],
  );
  return (
    <>
      <div className="markdown">
        <Markdown remarkPlugins={[remarkGfm]} components={components}>
          {source}
        </Markdown>
      </div>
      <SourcePassageDialog passages={selected} onClose={() => setSelected([])} onSeek={onSeek} />
    </>
  );
});
