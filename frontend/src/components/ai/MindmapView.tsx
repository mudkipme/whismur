import { useEffect, useRef, useState } from "react";
import type { IPureNode } from "markmap-common";
import { Markmap } from "markmap-view";
import { Maximize, Minimize, Scan, ZoomIn, ZoomOut } from "lucide-react";

import type { MindmapNode } from "@/api";
import { Button } from "@/components/ui/button";
import { formatTimestamp } from "@/lib/format";

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);

function toMarkmap(node: MindmapNode): IPureNode {
  const time = node.time != null ? ` <a class="mindmap-time" href="#t=${node.time}">${formatTimestamp(node.time)}</a>` : "";
  return { content: escapeHtml(node.label) + time, children: node.children.map(toMarkmap) };
}

/** An interactive mind map: drag to pan, scroll or pinch to zoom, click a circle to fold. */
export default function MindmapView({
  root,
  live,
  onSeek,
}: {
  root: MindmapNode;
  /** Refit as the map grows while it is written. */
  live: boolean;
  onSeek: (time: number) => void;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const markmapRef = useRef<Markmap | null>(null);
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    const markmap = Markmap.create(svgRef.current!, {
      duration: 300,
      maxWidth: 300,
      paddingX: 10,
      spacingVertical: 8,
      spacingHorizontal: 72,
      initialExpandLevel: -1,
    });
    markmapRef.current = markmap;
    return () => {
      markmap.destroy();
      markmapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const markmap = markmapRef.current;
    if (!markmap) return;
    // The map updates faster than a full transition while it streams in.
    markmap.setOptions({ autoFit: live, duration: live ? 100 : 300 });
    void markmap.setData(toMarkmap(root)).then(() => markmap.fit());
  }, [root, live]);

  useEffect(() => {
    const onChange = () => {
      setFullscreen(document.fullscreenElement === frameRef.current);
      setTimeout(() => void markmapRef.current?.fit(), 50);
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  return (
    <div ref={frameRef} className="mindmap relative h-[65vh] min-h-96 overflow-hidden rounded-lg border bg-background">
      <svg
        ref={svgRef}
        className="h-full w-full"
        onClickCapture={(e) => {
          const link = (e.target as Element).closest<HTMLAnchorElement>('a[href^="#t="]');
          if (!link) return;
          e.preventDefault();
          e.stopPropagation();
          onSeek(Number(link.getAttribute("href")!.slice(3)));
        }}
      />
      <div className="absolute bottom-2 right-2 flex gap-1 rounded-md border bg-background/90 p-0.5 shadow-sm backdrop-blur">
        <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Zoom in" onClick={() => void markmapRef.current?.rescale(1.25)}>
          <ZoomIn />
        </Button>
        <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Zoom out" onClick={() => void markmapRef.current?.rescale(0.8)}>
          <ZoomOut />
        </Button>
        <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Fit to view" onClick={() => void markmapRef.current?.fit()}>
          <Scan />
        </Button>
        {document.fullscreenEnabled ? (
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            aria-label={fullscreen ? "Exit full screen" : "Full screen"}
            onClick={() => void (fullscreen ? document.exitFullscreen() : frameRef.current?.requestFullscreen())}
          >
            {fullscreen ? <Minimize /> : <Maximize />}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
