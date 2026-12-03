import { memo, useMemo } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

const TIME = String.raw`(?:\d+:)?\d{1,2}:\d{2}`;
const CITATION = new RegExp(String.raw`\[(${TIME})(\s*[–—-]\s*${TIME})?\](?!\()`, "g");

function seconds(timestamp: string): number {
  return timestamp.split(":").reduce((total, part) => total * 60 + Number(part), 0);
}

/** Renders a summary; timestamp citations like [4:05] seek the player. */
export const SummaryMarkdown = memo(function SummaryMarkdown({
  content,
  onSeek,
}: {
  content: string;
  onSeek: (time: number) => void;
}) {
  const source = useMemo(
    () => content.replace(CITATION, (_, start: string, end = "") => `[${start}${end}](#t=${seconds(start)})`),
    [content],
  );
  const components = useMemo<Components>(
    () => ({
      a: ({ href, children }) =>
        href?.startsWith("#t=") ? (
          <button type="button" className="timestamp" onClick={() => onSeek(Number(href.slice(3)))}>
            {children}
          </button>
        ) : (
          <a href={href} target="_blank" rel="noreferrer">
            {children}
          </a>
        ),
    }),
    [onSeek],
  );
  return (
    <div className="markdown">
      <Markdown remarkPlugins={[remarkGfm]} components={components}>
        {source}
      </Markdown>
    </div>
  );
});
