import type { Context } from "@earendil-works/chord/context";
import type { UserMessage } from "@earendil-works/pi-ai";
import {
  type ConversationId,
  defineDoc,
  type DocumentReader,
  type EntryRecord,
  type HookApi,
} from "@earendil-works/pi-durable";
import type { Segment } from "@whismur/shared";

/** Half-open segment index range `[start, end)`. */
export type IndexRange = [number, number];

export type TranscriptReadState = {
  /** Merged ranges read via `read_transcript`. */
  read: IndexRange[];
  /** Merged ranges seen via `read_transcript` or `search_transcript`. */
  inspected: IndexRange[];
  /** Assistant entry IDs in a chat that failed final evidence validation. */
  rejectedEntries: number[];
};

export const TranscriptReadDoc = defineDoc<TranscriptReadState>({
  kind: "whismur.transcript.reads",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ read: [], inspected: [], rejectedEntries: [] }),
  checkpointWhen: () => true,
});

const EMPTY_READS: Readonly<TranscriptReadState> = { read: [], inspected: [], rejectedEntries: [] };

export async function readLedger(
  reader: DocumentReader,
  conversationId: ConversationId,
  context: Context,
): Promise<Readonly<TranscriptReadState>> {
  return (await reader.snapshot(TranscriptReadDoc, conversationId, context)) ?? EMPTY_READS;
}

export const USER_ENTRY_KIND = "whismur.user";
export const MAX_CITATION_REPAIRS = 2;
export const MAX_COVERAGE_NUDGES = 3;
export const MAX_MINDMAP_NUDGES = 2;
export const MAX_READ_REQUIRED_NUDGES = 2;

export const READ_REQUIRED_PREFIX = "Read the transcript with read_transcript before answering.";
export const COVERAGE_NUDGE_PREFIX = "You have read ";
export const CITATION_REPAIR_PREFIX = "The draft failed citation validation and has not been saved.";
export const MINDMAP_NUDGE_PREFIX = "Reading is complete. Call write_mindmap alone";

export function formatTime(seconds: number): string {
  const total = Math.floor(Math.max(0, seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

export function addRanges(existing: readonly IndexRange[], additions: readonly IndexRange[]): IndexRange[] {
  const sorted = [...existing, ...additions]
    .filter(([start, end]) => end > start)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: IndexRange[] = [];
  for (const [start, end] of sorted) {
    const last = merged.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

export function rangeCount(ranges: readonly IndexRange[]): number {
  return ranges.reduce((sum, [start, end]) => sum + (end - start), 0);
}

export function rangeContains(ranges: readonly IndexRange[], index: number): boolean {
  for (const [start, end] of ranges) {
    if (index < start) return false;
    if (index < end) return true;
  }
  return false;
}

export function missingRanges(ranges: readonly IndexRange[], total: number): IndexRange[] {
  const missing: IndexRange[] = [];
  let cursor = 0;
  for (const [start, end] of ranges) {
    if (start > cursor) missing.push([cursor, Math.min(start, total)]);
    cursor = Math.max(cursor, end);
    if (cursor >= total) break;
  }
  if (cursor < total) missing.push([cursor, total]);
  return missing;
}

export function formatRanges(ranges: readonly IndexRange[], maxShown = 24): string {
  const shown = ranges.slice(0, maxShown).map(([start, end]) => (end - start === 1 ? `#${start}` : `#${start}–#${end - 1}`));
  return ranges.length > maxShown ? `${shown.join(", ")} (and more)` : shown.join(", ");
}

export function formatProgress(read: readonly IndexRange[], total: number, readLimit: number): string {
  const count = rangeCount(read);
  if (count >= total) return `All ${total} transcript segments have been read.`;
  const missing = missingRanges(read, total);
  const next = missing[0]![0];
  return `Read ${count} of ${total} transcript segments. Next unread offset: ${next} (limit ${readLimit}).`;
}

export function inspectedGuide(inspected: readonly IndexRange[]): string {
  if (!inspected.length) return "No transcript segments have been inspected yet. Read the transcript before citing.";
  return `Inspected segment indexes: ${formatRanges(inspected)}. Cite only inspected segment indexes using [#index], and only for claims those segments support.`;
}

export const CITATION_INSTRUCTIONS =
  "Cite segments with their zero-based index in square brackets, such as [#42] or separate citations [#42] [#45]. Do not use ranges like [#42-#45], leading zeros like [#01], raw timestamps like [2:48], or Markdown links around citations; the app turns [#42] into a playable timestamp link. Citations are optional, not required on every sentence, but every citation you include must reference a segment you actually inspected.";

const FORGED_LINK = /\]\(#(?:s|t)=[^)\n]+\)/;
const RAW_TIMESTAMP_CITATION = /\[(?:\d+:)?\d{1,2}:\d{2}(?:\s*[–—-]\s*(?:\d+:)?\d{1,2}:\d{2})?\](?!\()/;
const SEGMENT_CITATION = /\[#[^\]\n]*\]/g;
const ADJACENT_LINKS = /(\[[^\]\n]+\]\(#s=\d+\))(?=\[[^\]\n]+\]\(#s=\d+\))/g;

export type CitationValidation = { ok: true; text: string } | { ok: false; reason: string };

/**
 * Validate every citation in model output against `inspected` and resolve `[#42]` into `[2:48](#s=42)`.
 * Sparse or absent citations are valid; any citation present must be well-formed and inspected.
 */
export function validateAndResolveCitations(
  text: string,
  segments: readonly Segment[],
  inspected: readonly IndexRange[],
): CitationValidation {
  if (FORGED_LINK.test(text)) {
    return { ok: false, reason: "Do not write internal citation links (#s= or #t=). Use [#index] citations instead." };
  }
  if (RAW_TIMESTAMP_CITATION.test(text)) {
    return { ok: false, reason: "Use segment index citations like [#42] instead of raw timestamps like [2:48]." };
  }

  let failure: string | null = null;
  const resolved = text.replace(SEGMENT_CITATION, (match) => {
    if (failure) return match;
    const parts = match
      .slice(1, -1)
      .split(",")
      .map((part) => part.trim());
    const links: string[] = [];
    for (const part of parts) {
      const parsed = /^#(0|[1-9]\d*)$/.exec(part);
      if (!parsed) {
        failure = `Malformed citation ${match}. Use single segment indexes like [#42] or separate citations [#42] [#45].`;
        return match;
      }
      const index = Number(parsed[1]);
      if (index >= segments.length) {
        failure = `Citation ${part} is out of range (transcript has segments #0–#${segments.length - 1}).`;
        return match;
      }
      if (!rangeContains(inspected, index)) {
        failure = `Citation ${part} refers to a segment you have not inspected. Cite only inspected segments or read it first.`;
        return match;
      }
      links.push(`[${formatTime(segments[index]!.start)}](#s=${index})`);
    }
    return links.join(" ");
  });

  if (failure) return { ok: false, reason: failure };
  return { ok: true, text: resolved.replace(ADJACENT_LINKS, "$1 ") };
}

/** Lenient best-effort citation formatting for live streaming previews and legacy chat history. */
export function resolveStreamingCitations(text: string, segments: readonly Segment[]): string {
  const replaced = text.replace(SEGMENT_CITATION, (match) => {
    const parts = match
      .slice(1, -1)
      .split(",")
      .map((part) => part.trim());
    const links: string[] = [];
    for (const part of parts) {
      const parsed = /^#(0|[1-9]\d*)$/.exec(part);
      if (!parsed) return match;
      const index = Number(parsed[1]);
      const segment = segments[index];
      if (!segment) return match;
      links.push(`[${formatTime(segment.start)}](#s=${index})`);
    }
    return links.join(" ");
  });
  return replaced.replace(ADJACENT_LINKS, "$1 ");
}

export function isInternalContinuation(text: string): boolean {
  return (
    text.startsWith(READ_REQUIRED_PREFIX) ||
    text.startsWith(COVERAGE_NUDGE_PREFIX) ||
    text.startsWith(CITATION_REPAIR_PREFIX) ||
    text.startsWith(MINDMAP_NUDGE_PREFIX)
  );
}

export function userEntryText(entry: EntryRecord): string | null {
  const message = (entry.model as { role?: string; content?: UserMessage["content"] }[] | undefined)?.find((m) => m.role === "user");
  if (!message) return null;
  if (typeof message.content === "string") return message.content;
  if (!Array.isArray(message.content)) return null;
  return message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
}

export function isRealUserEntry(entry: EntryRecord): boolean {
  if (entry.kind === USER_ENTRY_KIND) return true;
  if (entry.kind !== "pi.user") return false;
  const text = userEntryText(entry);
  return text !== null && !isInternalContinuation(text);
}

export interface TurnContinuationCounts {
  coverage: number;
  citation: number;
  readRequired: number;
  mindmap: number;
}

/** Count internal `onYield` continuations already issued in the current user turn. */
export async function countTurnContinuations(api: HookApi, context: Context): Promise<TurnContinuationCounts> {
  const counts: TurnContinuationCounts = { coverage: 0, citation: 0, readRequired: 0, mindmap: 0 };
  let cursor = undefined;
  do {
    const page = await api.entries({}, 100, cursor, context);
    for (const entry of page.items) {
      if (isRealUserEntry(entry)) return counts;
      if (entry.kind !== "pi.user") continue;
      const text = userEntryText(entry) ?? "";
      if (text.startsWith(COVERAGE_NUDGE_PREFIX)) counts.coverage++;
      else if (text.startsWith(CITATION_REPAIR_PREFIX)) counts.citation++;
      else if (text.startsWith(READ_REQUIRED_PREFIX)) counts.readRequired++;
      else if (text.startsWith(MINDMAP_NUDGE_PREFIX)) counts.mindmap++;
    }
    cursor = page.next;
  } while (cursor);
  return counts;
}
