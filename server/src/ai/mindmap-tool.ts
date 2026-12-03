import { defineExtension, defineTool, section } from "@earendil-works/pi-durable";
import { arr, obj, opt, str } from "@earendil-works/pi-schema";
import type { MindmapNode } from "@whismur/shared";
import { READ_LIMIT } from "./transcript-tools";

export const WRITE_MINDMAP = "write_mindmap";

const MAX_LABEL = 160;
const MAX_CHILDREN = 12;
/** Child list of each level below the root: topics, their points, the points' details. */
const LEVELS = ["topics", "points", "details"] as const;

const time = opt(str({ description: 'Start time of the segment where this comes up, as you would cite it, such as "4:05".' }));
const detail = obj({ label: str({ description: "A fact, example, number, name or action item." }), time });
const point = obj({
  label: str({ description: "A key point, decision or question, in one short phrase or sentence." }),
  time,
  details: opt(arr(detail, { description: "Supporting details, only where they add information." })),
});
const topic = obj({
  label: str({ description: "A main topic, in a few words." }),
  time,
  points: arr(point, { description: "The topic's key points, in the order they come up." }),
});

const MINDMAP_GUIDE = `Your job is to turn the transcription into a mind map. Read all of it first: page through it with read_transcript at offsets 0, ${READ_LIMIT}, ${READ_LIMIT * 2}, and so on until it reports the end.

Then call ${WRITE_MINDMAP} once with the whole map. Its title names what the recording is about. Group the content into 3 to 8 main topics in the order they come up; under each, list its key points, decisions, open questions and action items, with details under a point only where they add information. Keep every label short, without Markdown, in the language of the transcription. Give topics and points the time where they come up. The mind map is your answer: do not write it out as text.`;

/** Seconds from a cited time such as "4:05", "[1:02:30]" or "4:05–4:09"; null when there is none. */
export function parseTime(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : null;
  const match = typeof value === "string" ? /(\d+(?::\d{1,2}){1,2})/.exec(value) : null;
  if (!match) return null;
  return match[1]!.split(":").reduce((total, part) => total * 60 + Number(part), 0);
}

function clean(value: unknown): string {
  if (typeof value !== "string") return "";
  const label = value.replace(/\s+/g, " ").trim();
  return label.length > MAX_LABEL ? `${label.slice(0, MAX_LABEL - 1)}…` : label;
}

function node(value: unknown, depth: number): MindmapNode | null {
  if (!value || typeof value !== "object") return null;
  const fields = value as Record<string, unknown>;
  const label = clean(depth === 0 ? fields.title : fields.label);
  if (!label) return null;
  const key = LEVELS[depth];
  const items = key && Array.isArray(fields[key]) ? (fields[key] as unknown[]) : [];
  const children = items
    .slice(0, MAX_CHILDREN)
    .map((item) => node(item, depth + 1))
    .filter((child): child is MindmapNode => child !== null);
  return { label, time: depth === 0 ? null : parseTime(fields.time), children };
}

/** The mind map in `write_mindmap` arguments, complete or still streaming in; null without a title. */
export function toMindmap(args: unknown): MindmapNode | null {
  return node(args, 0);
}

export const MindmapGuide = defineExtension({
  name: "whismur.mindmap",
  tools: [
    defineTool({
      name: WRITE_MINDMAP,
      description: "Save the mind map of the transcription. Call it once, after reading the transcription, with the complete map.",
      parameters: obj({
        title: str({ description: "What the recording is about, in a few words." }),
        topics: arr(topic, { description: "The main topics, in the order they come up." }),
      }),
      replay: "safe",
      execute: async (args) => {
        const mindmap = toMindmap(args);
        if (!mindmap?.children.length) {
          return { output: [{ type: "text", text: "The mind map needs a title and at least one topic with a label." }], isError: true };
        }
        return {
          output: [{ type: "text", text: "Mind map saved." }],
          details: { activity: "Drawing the mind map", mindmap },
          control: { terminate: true },
        };
      },
    }),
  ],
  sections: [section("task", () => MINDMAP_GUIDE, { tag: false })],
});
