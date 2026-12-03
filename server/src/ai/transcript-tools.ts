import { type ConversationId, defineExtension, defineTool, section } from "@earendil-works/pi-durable";
import { int, obj, opt, str } from "@earendil-works/pi-schema";
import type { Segment } from "@whismur/shared";

export const READ_LIMIT = 30;
const SEARCH_LIMIT = 20;
const SEARCH_MAX = 50;

/** The transcription behind a summary's or chat's conversation. */
export interface TranscriptSource {
  segments(conversationId: ConversationId): Segment[] | null;
  /** Title, date, length, language and speakers, one per line. */
  facts(conversationId: ConversationId): string | null;
}

export function formatTime(seconds: number): string {
  const total = Math.floor(Math.max(0, seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

function formatSegment(segment: Segment, index: number): string {
  const speaker = segment.speaker ? `${segment.speaker}: ` : "";
  return `#${index} [${formatTime(segment.start)}–${formatTime(segment.end)}] ${speaker}${segment.text}`;
}

function text(value: string) {
  return [{ type: "text" as const, text: value }];
}

function normalize(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase();
}

/** A tool call for people, as it runs or after it ran. */
export function describeCall(call: { name: string; arguments: object }, tense: "present" | "past"): string {
  const args = call.arguments as { offset?: unknown; limit?: unknown; query?: unknown };
  const now = tense === "present";
  if (call.name === "read_transcript") {
    if (typeof args.offset !== "number") return now ? "Reading the transcript" : "Read the transcript";
    const from = args.offset + 1;
    const to = from + Math.min(typeof args.limit === "number" ? args.limit : READ_LIMIT, READ_LIMIT) - 1;
    return `${now ? "Reading" : "Read"} segments ${from}–${to}`;
  }
  if (call.name === "search_transcript") {
    if (typeof args.query !== "string" || !args.query.trim()) return now ? "Searching the transcript" : "Searched the transcript";
    return `${now ? "Searching" : "Searched"} for “${args.query.trim()}”`;
  }
  return `${now ? "Using" : "Used"} ${call.name}`;
}

export function readTranscript(segments: Segment[], offset: number, limit = READ_LIMIT) {
  const total = segments.length;
  if (offset >= total) {
    return {
      output: text(`Offset ${offset} is past the end: the transcript has ${total} segments (#0–#${total - 1}).`),
      isError: true,
    };
  }
  const page = segments.slice(offset, offset + Math.min(limit, READ_LIMIT));
  const end = offset + page.length;
  const lines = page.map((segment, i) => formatSegment(segment, offset + i));
  const footer = end < total ? `Next offset: ${end}.` : "End of transcript.";
  return {
    output: text(`Segments #${offset}–#${end - 1} of ${total}:\n${lines.join("\n")}\n${footer}`),
    details: { activity: `Reading segments ${offset + 1}–${end} of ${total}` },
  };
}

export function searchTranscript(segments: Segment[], query: string, limit = SEARCH_LIMIT) {
  const phrase = normalize(query.trim());
  const terms = [...new Set(phrase.split(/\s+/).filter(Boolean))];
  const scored: { index: number; score: number }[] = [];
  segments.forEach((segment, index) => {
    const haystack = normalize(segment.text);
    if (haystack.includes(phrase)) {
      scored.push({ index, score: terms.length + 1 });
      return;
    }
    const hits = terms.filter((term) => haystack.includes(term)).length;
    if (hits) scored.push({ index, score: hits });
  });
  const activity = { activity: `Searching for “${query.trim()}”` };
  if (!scored.length) return { output: text(`No segments mention “${query.trim()}”.`), details: activity };

  const shown = scored
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, Math.min(limit, SEARCH_MAX))
    .sort((a, b) => a.index - b.index);
  const header =
    shown.length < scored.length
      ? `${scored.length} matching segments, best ${shown.length} shown in order:`
      : `${scored.length} matching segment${scored.length === 1 ? "" : "s"}:`;
  const lines = shown.map(({ index }) => formatSegment(segments[index]!, index));
  return {
    output: text(`${header}\n${lines.join("\n")}\nUse read_transcript with an offset near a match to see its context.`),
    details: activity,
  };
}

const TOOLS_GUIDE = `You work with the transcription of an audio recording, which is only available through your tools:
- read_transcript returns up to ${READ_LIMIT} segments starting at an offset. Each line is "#index [start–end] Speaker: text".
- search_transcript finds the segments that mention a word or phrase.
Request several pages or searches in one turn to go faster.

Base every statement on the transcription; never invent names, numbers, or facts. Transcription errors are possible, so prefer the meaning that fits the context. Refer to speakers by name when the transcript reveals it, otherwise by their labels. Cite moments with the start time of the segment in square brackets, such as [4:05] or [1:02:30].`;

const SUMMARY_GUIDE = `Your job is to summarize the transcription. Read all of it before you write: page through it with read_transcript at offsets 0, ${READ_LIMIT}, ${READ_LIMIT * 2}, and so on until it reports the end. Use search_transcript to revisit passages.

Then answer with the summary only, in Markdown, without a preamble or closing remarks. Write in the language of the transcription unless the instructions say otherwise.`;

const CHAT_GUIDE = `Your job is to answer the user's questions about the transcription. Search for the words a question is about, then read around the matches for context. When a question needs the whole recording, such as listing everything that was mentioned or decided, read all of it with read_transcript instead of relying on searches. Words may be transcribed imperfectly, so also try spelling variants and related terms.

Answer in Markdown, concisely, in the language of the user's question. Cite the moments your answer relies on. If the transcription does not answer the question, say so plainly.`;

export function transcriptExtension(source: TranscriptSource) {
  const load = (conversationId: ConversationId) => {
    const segments = source.segments(conversationId);
    if (!segments) throw new Error("This conversation has no transcription.");
    return segments;
  };
  const read = defineTool({
    name: "read_transcript",
    description: `Read up to ${READ_LIMIT} consecutive transcript segments starting at a zero-based segment offset.`,
    parameters: obj({
      offset: int({ minimum: 0, description: "Index of the first segment to read, starting at 0." }),
      limit: opt(int({ minimum: 1, maximum: READ_LIMIT, description: `Number of segments, at most ${READ_LIMIT} (default ${READ_LIMIT}).` })),
    }),
    replay: "safe",
    execute: async (args, api, context) => {
      const result = readTranscript(load(api.conversationId), args.offset, args.limit);
      if (result.details) await api.details(result.details, context);
      return result;
    },
  });

  const search = defineTool({
    name: "search_transcript",
    description: "Find transcript segments that mention a word or phrase, case-insensitively. Returns segment indexes and times.",
    parameters: obj({
      query: str({ minLength: 1, description: "Word or phrase to look for." }),
      limit: opt(int({ minimum: 1, maximum: SEARCH_MAX, description: `Maximum matches to return (default ${SEARCH_LIMIT}).` })),
    }),
    replay: "safe",
    execute: async (args, api, context) => {
      const result = searchTranscript(load(api.conversationId), args.query, args.limit);
      await api.details(result.details, context);
      return result;
    },
  });

  return defineExtension({
    name: "whismur.transcript",
    tools: [read, search],
    sections: [
      section("tools", () => TOOLS_GUIDE, { tag: false }),
      section("transcription", (input) => source.facts(input.conversationId) ?? undefined),
    ],
  });
}

export const SummaryGuide = defineExtension({
  name: "whismur.summary",
  sections: [section("task", () => SUMMARY_GUIDE, { tag: false })],
});

export const ChatGuide = defineExtension({
  name: "whismur.chat",
  sections: [section("task", () => CHAT_GUIDE, { tag: false })],
});
