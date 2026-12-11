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

const MAX_NODES = 47;
const MAX_DEPTH = 3;
const MAX_CHILDREN = 12;
const MAX_LABEL = 100;
const MAX_NODE_REFS = 8;

const flatNode = obj({
  id: int({ minimum: 1, description: "Unique positive integer ID for this node (1, 2, 3, ...)." }),
  parent: int({ minimum: 0, description: "Parent node ID (0 for top-level topics; list each parent before its children)." }),
  label: str({ description: "Short plain-text title (at most 100 characters, no Markdown)." }),
  refs: opt(
    arr(int({ minimum: 0 }), {
      maxItems: MAX_NODE_REFS,
      description: "Zero-based segment indexes from read_transcript (for example [42] for #42). Required on leaf nodes; grouping nodes may omit or pass [].",
    }),
  ),
});

const MINDMAP_GUIDE = `Your job is to turn the transcription into a compact mind map in the recording's language and writing system. Group the main themes and concrete points. Read all of it first: page through it with read_transcript at offsets 0, ${READ_LIMIT}, ${READ_LIMIT * 2}, and so on until every segment has been read.

Then call ${WRITE_MINDMAP} alone in its own turn with the flat node list:
- title names what the recording is about (short plain text, no Markdown).
- nodes is a flat array of 1 to ${MAX_NODES} items (aim for 8 to 20; use fewer for short recordings and do not pad the map).
- Root is 0. Give every node a unique positive integer id and list each parent before its children.
- Use at most ${MAX_DEPTH} levels below the root and at most ${MAX_CHILDREN} children per parent.
- Keep every label short plain text (at most ${MAX_LABEL} characters, no Markdown) in the language and writing system of the transcription.
- Cite every leaf node with 1 to 3 zero-based segment indexes in refs (such as [42]); grouping nodes may pass [] and the app derives their refs and timestamps from their children. Never write timestamps in refs.
The mind map is your answer: do not write it out as text.`;

const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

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

/** Lenient conversion of flat `write_mindmap` arguments for live streaming previews; null without a title. */
export function toMindmap(args: unknown, segments: readonly Segment[] = []): MindmapNode | null {
  if (!args || typeof args !== "object") return null;
  const fields = args as Record<string, unknown>;
  const title = clean(fields.title);
  if (!title) return null;
  const rawNodes = Array.isArray(fields.nodes) ? fields.nodes.slice(0, MAX_NODES) : [];

  const depths = new Map<number, number>([[0, 0]]);
  const childrenByParent = new Map<number, { id: number; label: string; refs: number[] }[]>();

  for (const raw of rawNodes) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const id = typeof item.id === "number" && Number.isInteger(item.id) && item.id > 0 ? item.id : null;
    const parent = typeof item.parent === "number" && Number.isInteger(item.parent) && item.parent >= 0 ? item.parent : null;
    const label = clean(item.label);
    if (id === null || parent === null || !label || depths.has(id)) continue;
    const parentDepth = depths.get(parent);
    if (parentDepth === undefined || parentDepth >= MAX_DEPTH) continue;
    const siblings = childrenByParent.get(parent) ?? [];
    if (siblings.length >= MAX_CHILDREN) continue;
    const direct: number[] = [];
    if (Array.isArray(item.refs)) {
      for (const ref of item.refs) {
        const index = parseSegmentRef(ref);
        if (index !== null && index < segments.length) direct.push(index);
      }
    }
    depths.set(id, parentDepth + 1);
    siblings.push({ id, label, refs: direct });
    childrenByParent.set(parent, siblings);
  }

  const build = (id: number, label: string, direct: number[]): MindmapNode => {
    const children = (childrenByParent.get(id) ?? []).map((child) => build(child.id, child.label, child.refs));
    const combined = uniqueRefs([direct, ...children.map((child) => child.segments ?? [])]);
    const first = combined[0];
    const time = id === 0 || first === undefined ? null : (segments[first]?.start ?? null);
    return { label, time, ...(combined.length ? { segments: combined } : {}), children };
  };

  return build(0, title, []);
}

export type MindmapValidation = { ok: true; mindmap: MindmapNode } | { ok: false; error: string };

/** Strictly validate flat `write_mindmap` arguments against the transcript and inspected segments. */
export function validateMindmap(
  args: unknown,
  segments: readonly Segment[],
  inspected: readonly IndexRange[],
): MindmapValidation {
  if (!args || typeof args !== "object") return { ok: false, error: "Expected an object with title and nodes." };
  const fields = args as Record<string, unknown>;
  const rawTitle = typeof fields.title === "string" ? fields.title.replace(/\s+/g, " ").trim() : "";
  if (!rawTitle || rawTitle.length > MAX_LABEL || CONTROL_CHARS.test(rawTitle)) {
    return { ok: false, error: `title must be plain text of 1 to ${MAX_LABEL} characters.` };
  }
  if (!Array.isArray(fields.nodes) || fields.nodes.length === 0 || fields.nodes.length > MAX_NODES) {
    return { ok: false, error: `nodes must contain 1 to ${MAX_NODES} items.` };
  }

  const depths = new Map<number, number>([[0, 0]]);
  const childrenByParent = new Map<number, { id: number; label: string; refs: number[] }[]>();

  for (const raw of fields.nodes) {
    if (!raw || typeof raw !== "object") return { ok: false, error: "Every item in nodes must be an object." };
    const item = raw as Record<string, unknown>;
    const id = item.id;
    const parent = item.parent;
    if (typeof id !== "number" || !Number.isInteger(id) || id <= 0) {
      return { ok: false, error: `Invalid node id ${JSON.stringify(id)}. Use unique positive integers.` };
    }
    if (depths.has(id)) return { ok: false, error: `Duplicate node id ${id}.` };
    if (typeof parent !== "number" || !Number.isInteger(parent) || parent < 0) {
      return { ok: false, error: `Invalid parent ${JSON.stringify(parent)} on node ${id}.` };
    }
    const parentDepth = depths.get(parent);
    if (parentDepth === undefined) {
      return { ok: false, error: `Node ${id} references parent ${parent} before it is defined. List each parent before its children (root is 0).` };
    }
    if (parentDepth >= MAX_DEPTH) {
      return { ok: false, error: `Node ${id} exceeds the maximum depth of ${MAX_DEPTH} levels below root.` };
    }
    const label = typeof item.label === "string" ? item.label.replace(/\s+/g, " ").trim() : "";
    if (!label || label.length > MAX_LABEL || CONTROL_CHARS.test(label)) {
      return { ok: false, error: `Node ${id} label must be plain text of 1 to ${MAX_LABEL} characters.` };
    }
    const siblings = childrenByParent.get(parent) ?? [];
    if (siblings.length >= MAX_CHILDREN) {
      return { ok: false, error: `Parent ${parent} has more than ${MAX_CHILDREN} children.` };
    }

    const direct: number[] = [];
    if (item.refs !== undefined) {
      if (!Array.isArray(item.refs)) return { ok: false, error: `refs on node ${id} must be an array of segment indexes.` };
      if (item.refs.length > MAX_NODE_REFS) return { ok: false, error: `Node ${id} has more than ${MAX_NODE_REFS} refs.` };
      for (const ref of item.refs) {
        const index = parseSegmentRef(ref);
        if (index === null) {
          return { ok: false, error: `Invalid ref ${JSON.stringify(ref)} on node ${id} (“${label}”). Use zero-based integer segment indexes.` };
        }
        if (index >= segments.length) {
          return { ok: false, error: `Ref #${index} on node ${id} (“${label}”) is out of range (transcript has segments #0–#${segments.length - 1}).` };
        }
        if (!rangeContains(inspected, index)) {
          return { ok: false, error: `Ref #${index} on node ${id} (“${label}”) was not inspected. Cite only inspected segment indexes.` };
        }
        direct.push(index);
      }
    }

    depths.set(id, parentDepth + 1);
    siblings.push({ id, label, refs: direct });
    childrenByParent.set(parent, siblings);
  }

  if (!(childrenByParent.get(0)?.length)) {
    return { ok: false, error: "The mind map needs at least one top-level node with parent 0." };
  }

  const build = (id: number, label: string, direct: number[]): { node: MindmapNode } | { error: string } => {
    const children: MindmapNode[] = [];
    for (const child of childrenByParent.get(id) ?? []) {
      const built = build(child.id, child.label, child.refs);
      if ("error" in built) return built;
      children.push(built.node);
    }
    const combined = uniqueRefs([direct, ...children.map((child) => child.segments ?? [])]);
    if (id !== 0 && combined.length === 0) {
      return { error: `Leaf node ${id} (“${label}”) needs at least one supporting segment index in refs.` };
    }
    const first = combined[0];
    const time = id === 0 || first === undefined ? null : (segments[first]?.start ?? null);
    return { node: { label, time, segments: combined, children } };
  };

  const built = build(0, rawTitle, []);
  return "error" in built ? { ok: false, error: built.error } : { ok: true, mindmap: built.node };
}

export function mindmapExtension(source: TranscriptSource) {
  return defineExtension({
    name: "whismur.mindmap",
    tools: [
      defineTool({
        name: WRITE_MINDMAP,
        description: `Save the mind map of the transcription as a flat node list. Call it alone, after reading every segment, with title and 1–${MAX_NODES} nodes.`,
        parameters: obj({
          title: str({ description: "What the recording is about, in a few words." }),
          nodes: arr(flatNode, {
            minItems: 1,
            maxItems: MAX_NODES,
            description: "Flat list of nodes (root is 0; list each parent before its children).",
          }),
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
