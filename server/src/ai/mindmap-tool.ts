import type { AssistantMessage } from "@earendil-works/pi-ai";
import { defineExtension, defineTool, GenerationTask, hook, section, ToolTask } from "@earendil-works/pi-durable";
import { arr, int, obj, opt, str } from "@earendil-works/pi-schema";
import type { MindmapNode, Segment } from "@whismur/shared";
import {
  countTurnContinuations,
  COVERAGE_NUDGE_PREFIX,
  formatProgress,
  type IndexRange,
  MAX_COVERAGE_NUDGES,
  MAX_MINDMAP_NUDGES,
  MINDMAP_NUDGE_PREFIX,
  missingRanges,
  rangeContains,
  rangeCount,
  readLedger,
} from "./evidence";
import { READ_LIMIT, type TranscriptSource } from "./transcript-tools";

export const WRITE_MINDMAP = "write_mindmap";

const MAX_LABEL = 160;
const MAX_CHILDREN = 12;
const MAX_NODE_REFS = 8;
/** Child list of each level below the root: topics, their points, the points' details. */
const LEVELS = ["topics", "points", "details"] as const;

const refs = opt(
  arr(int({ minimum: 0 }), {
    maxItems: MAX_NODE_REFS,
    description: "Zero-based segment indexes from read_transcript that support this item (for example [42] for #42). Required on leaf items; parent topics can omit refs and inherit them from their children.",
  }),
);
const detail = obj({ label: str({ description: "A fact, example, number, name or action item." }), refs });
const point = obj({
  label: str({ description: "A key point, decision or question, in one short phrase or sentence." }),
  refs,
  details: opt(arr(detail, { description: "Supporting details, only where they add information." })),
});
const topic = obj({
  label: str({ description: "A main topic, in a few words." }),
  refs,
  points: arr(point, { description: "The topic's key points, in the order they come up." }),
});

const MINDMAP_GUIDE = `Your job is to turn the transcription into a mind map. Read all of it first: page through it with read_transcript at offsets 0, ${READ_LIMIT}, ${READ_LIMIT * 2}, and so on until every segment has been read.

Then call ${WRITE_MINDMAP} alone in its own turn with the whole map. Its title names what the recording is about. Group the content into 3 to 8 main topics in the order they come up; under each, list its key points, decisions, open questions and action items, with details under a point only where they add information. Keep every label short, without Markdown, in the language of the transcription. Cite every concrete leaf item with 1 to 3 segment indexes in refs (such as [42]); grouping nodes can omit refs and inherit them from their children. Never write timestamps in refs—the app derives timestamps from verified segment indexes. The mind map is your answer: do not write it out as text.`;

function clean(value: unknown): string {
  if (typeof value !== "string") return "";
  const label = value.replace(/\s+/g, " ").trim();
  return label.length > MAX_LABEL ? `${label.slice(0, MAX_LABEL - 1)}…` : label;
}

/** Parse a segment index from an integer (42) or "#42" string; null if malformed. */
export function parseSegmentRef(value: unknown): number | null {
  if (typeof value === "number") return Number.isInteger(value) && value >= 0 ? value : null;
  if (typeof value === "string") {
    const match = /^#?(0|[1-9]\d*)$/.exec(value.trim());
    return match ? Number(match[1]) : null;
  }
  return null;
}

function uniqueRefs(lists: readonly (readonly number[])[]): number[] {
  const seen = new Set<number>();
  const merged: number[] = [];
  for (const list of lists) {
    for (const index of list) {
      if (seen.has(index)) continue;
      seen.add(index);
      merged.push(index);
      if (merged.length >= MAX_NODE_REFS) return merged;
    }
  }
  return merged;
}

function buildStreamingNode(value: unknown, depth: number, segments: readonly Segment[]): MindmapNode | null {
  if (!value || typeof value !== "object") return null;
  const fields = value as Record<string, unknown>;
  const label = clean(depth === 0 ? fields.title : fields.label);
  if (!label) return null;
  const key = LEVELS[depth];
  const items = key && Array.isArray(fields[key]) ? (fields[key] as unknown[]) : [];
  const children = items
    .slice(0, MAX_CHILDREN)
    .map((item) => buildStreamingNode(item, depth + 1, segments))
    .filter((child): child is MindmapNode => child !== null);

  const direct: number[] = [];
  if (depth > 0 && Array.isArray(fields.refs)) {
    for (const raw of fields.refs) {
      const index = parseSegmentRef(raw);
      if (index !== null && index < segments.length) direct.push(index);
    }
  }
  const combined = uniqueRefs([direct, ...children.map((child) => child.segments ?? [])]);
  const first = combined[0];
  const time = depth === 0 || first === undefined ? null : (segments[first]?.start ?? null);
  return { label, time, ...(combined.length ? { segments: combined } : {}), children };
}

/** Lenient conversion of `write_mindmap` arguments for live streaming previews; null without a title. */
export function toMindmap(args: unknown, segments: readonly Segment[] = []): MindmapNode | null {
  return buildStreamingNode(args, 0, segments);
}

export type MindmapValidation = { ok: true; mindmap: MindmapNode } | { ok: false; error: string };

/** Strictly validate `write_mindmap` arguments against the transcript and inspected segments. */
export function validateMindmap(
  args: unknown,
  segments: readonly Segment[],
  inspected: readonly IndexRange[],
): MindmapValidation {
  if (!args || typeof args !== "object") return { ok: false, error: "Expected a mind map object with title and topics." };

  const validateNode = (value: unknown, depth: number): { node: MindmapNode } | { error: string } => {
    if (!value || typeof value !== "object") return { error: "Each mind map node must be an object." };
    const fields = value as Record<string, unknown>;
    const label = clean(depth === 0 ? fields.title : fields.label);
    if (!label) return { error: depth === 0 ? "The mind map needs a non-empty title." : "Every node needs a non-empty label." };

    const key = LEVELS[depth];
    const rawItems = key ? fields[key] : undefined;
    if (depth === 0 && (!Array.isArray(rawItems) || rawItems.length === 0)) {
      return { error: "The mind map needs a title and at least one topic." };
    }
    const items = Array.isArray(rawItems) ? rawItems : [];
    if (items.length > MAX_CHILDREN) {
      return { error: `“${label}” has ${items.length} children; at most ${MAX_CHILDREN} are allowed.` };
    }

    const children: MindmapNode[] = [];
    for (const item of items) {
      const built = validateNode(item, depth + 1);
      if ("error" in built) return built;
      children.push(built.node);
    }

    const direct: number[] = [];
    if (depth > 0 && fields.refs !== undefined) {
      if (!Array.isArray(fields.refs)) return { error: `refs on “${label}” must be an array of segment indexes.` };
      if (fields.refs.length > MAX_NODE_REFS) {
        return { error: `“${label}” has too many refs (at most ${MAX_NODE_REFS}).` };
      }
      for (const raw of fields.refs) {
        const index = parseSegmentRef(raw);
        if (index === null) {
          return { error: `Invalid ref ${JSON.stringify(raw)} on “${label}”. Use zero-based integer segment indexes.` };
        }
        if (index >= segments.length) {
          return { error: `Ref #${index} on “${label}” is out of range (transcript has segments #0–#${segments.length - 1}).` };
        }
        if (!rangeContains(inspected, index)) {
          return { error: `Ref #${index} on “${label}” was not inspected. Cite only inspected segment indexes.` };
        }
        direct.push(index);
      }
    }

    const combined = uniqueRefs([direct, ...children.map((child) => child.segments ?? [])]);
    if (depth > 0 && combined.length === 0) {
      return { error: `Leaf node “${label}” needs at least one supporting segment index in refs.` };
    }

    const first = combined[0];
    const time = depth === 0 || first === undefined ? null : (segments[first]?.start ?? null);
    return { node: { label, time, segments: combined, children } };
  };

  const built = validateNode(args, 0);
  return "error" in built ? { ok: false, error: built.error } : { ok: true, mindmap: built.node };
}

export function mindmapExtension(source: TranscriptSource) {
  return defineExtension({
    name: "whismur.mindmap",
    tools: [
      defineTool({
        name: WRITE_MINDMAP,
        description: "Save the mind map of the transcription. Call it alone, after reading every segment, with the complete map and verified segment refs.",
        parameters: obj({
          title: str({ description: "What the recording is about, in a few words." }),
          topics: arr(topic, { description: "The main topics, in the order they come up." }),
        }),
        replay: "safe",
        execute: async (args, api, context) => {
          const segments = source.segments(api.conversationId);
          if (!segments?.length) {
            return { output: [{ type: "text", text: "This conversation has no transcription." }], isError: true };
          }
          const ledger = await readLedger(api, api.conversationId, context);
          const readCount = rangeCount(ledger.read);
          if (readCount < segments.length) {
            const missing = missingRanges(ledger.read, segments.length);
            const next = missing[0]![0];
            return {
              output: [
                {
                  type: "text",
                  text: `You have read ${readCount} of ${segments.length} segments. Read the remaining segments (starting at offset ${next}) before calling ${WRITE_MINDMAP}.`,
                },
              ],
              isError: true,
            };
          }
          const validation = validateMindmap(args, segments, ledger.inspected);
          if (!validation.ok) {
            return {
              output: [
                {
                  type: "text",
                  text: `Invalid mind map: ${validation.error} Fix the ${WRITE_MINDMAP} arguments using only inspected segment indexes; do not re-read the transcript.`,
                },
              ],
              isError: true,
            };
          }
          return {
            output: [{ type: "text", text: "Mind map saved." }],
            details: { activity: "Drawing the mind map", mindmap: validation.mindmap },
            control: { terminate: true },
          };
        },
      }),
    ],
    sections: [
      section("task", () => MINDMAP_GUIDE, { tag: false }),
      section("progress", async (input, context) => {
        const segments = source.segments(input.conversationId);
        if (!segments?.length) return undefined;
        const ledger = await readLedger(input.read, input.conversationId, context);
        const progress = formatProgress(ledger.read, segments.length, READ_LIMIT);
        return rangeCount(ledger.read) >= segments.length
          ? `${progress} Call ${WRITE_MINDMAP} alone now; no further reading is needed.`
          : progress;
      }, { tag: false }),
    ],
    hooks: [
      hook(ToolTask, {
        beforeTool: async (call, api, context) => {
          if (call.name !== WRITE_MINDMAP) return undefined;
          const page = await api.entries({}, 10, undefined, context);
          for (const entry of page.items) {
            if (entry.kind !== "pi.assistant") continue;
            const message = entry.model?.[0] as AssistantMessage | undefined;
            const calls = (message?.content ?? []).filter((block) => block.type === "toolCall");
            if (calls.length > 1) {
              return { block: `Call ${WRITE_MINDMAP} alone in its own turn after reading all segments. Do not combine it with other tool calls.` };
            }
            break;
          }
          return undefined;
        },
      }),
      hook(GenerationTask, {
        onYield: async (message, api, context) => {
          if (message.stopReason !== "stop") return undefined;
          const segments = source.segments(api.conversationId);
          if (!segments?.length) return undefined;
          const ledger = await readLedger(api, api.conversationId, context);
          const counts = await countTurnContinuations(api, context);
          const readCount = rangeCount(ledger.read);
          if (readCount < segments.length) {
            if (counts.coverage >= MAX_COVERAGE_NUDGES) return undefined;
            const missing = missingRanges(ledger.read, segments.length);
            const offsets = missing.slice(0, 6).map(([start]) => start).join(", ");
            return {
              kind: "continue",
              continue: `${COVERAGE_NUDGE_PREFIX}${readCount} of ${segments.length} segments. Read the remaining segments with read_transcript starting at offset ${offsets}, then call ${WRITE_MINDMAP} alone.`,
            };
          }
          if (counts.mindmap >= MAX_MINDMAP_NUDGES) return undefined;
          return {
            kind: "continue",
            continue: `${MINDMAP_NUDGE_PREFIX} with the complete mind map. A text response does not save the mind map.`,
          };
        },
      }),
    ],
  });
}
