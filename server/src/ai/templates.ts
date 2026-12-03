import type { Database } from "bun:sqlite";
import { HTTPException } from "hono/http-exception";
import type { SummaryTemplate, SummaryTemplateInput } from "@whismur/shared";

const BUILTIN_TEMPLATES: SummaryTemplate[] = [
  {
    id: "builtin:summary",
    name: "Summary",
    builtin: true,
    prompt: `Write a well-structured summary.

## Overview
Two to four sentences on what this recording is about and its outcome.

## Key points
The main points in the order they came up, grouped under short headings when the recording covers several topics.

## Takeaways
Conclusions, decisions, or open questions, if any.`,
  },
  {
    id: "builtin:meeting",
    name: "Meeting minutes",
    builtin: true,
    prompt: `Write meeting minutes.

## Overview
One short paragraph: purpose of the meeting and the main outcome.

## Participants
The speakers and, where the transcript reveals it, their names or roles.

## Discussion
Each agenda topic as a heading with the arguments, data, and positions raised.

## Decisions
A bullet list of what was decided.

## Action items
A checklist (\`- [ ] task — owner, due date\`), leaving out owner or date when nobody stated them.

## Open questions
Anything left unresolved.`,
  },
  {
    id: "builtin:lecture",
    name: "Lecture notes",
    builtin: true,
    prompt: `Write study notes for this lecture or talk.

## Topic
What the lecture covers and its learning goals.

## Notes
The main concepts in order, each with a heading, a clear explanation, and the examples the speaker used.

## Key terms
Terms and definitions introduced.

## Review questions
Five questions a student could use to test their understanding.`,
  },
  {
    id: "builtin:interview",
    name: "Interview",
    builtin: true,
    prompt: `Summarize this interview or conversation.

## Overview
Who is talking (as far as the transcript reveals) and what the conversation is about.

## Highlights
The main questions and the substance of each answer.

## Notable quotes
Up to five short verbatim quotes, each with its speaker and timestamp.

## Insights
What a reader should take away from the conversation.`,
  },
  {
    id: "builtin:actions",
    name: "Action items",
    builtin: true,
    prompt: `List every task, commitment, follow-up, and deadline mentioned, as a Markdown checklist (\`- [ ] task — owner, due date [timestamp]\`), grouped by owner when owners are known. Leave out owner or date when nobody stated them. If nothing actionable was said, say so in one sentence.`,
  },
  {
    id: "builtin:brief",
    name: "Brief",
    builtin: true,
    prompt: `Write a brief of at most five sentences that tells a busy reader what was said and why it matters. No headings.`,
  },
];

interface TemplateRow {
  id: string;
  name: string;
  prompt: string;
}

function validate(input: Partial<SummaryTemplateInput> | null): SummaryTemplateInput {
  const name = typeof input?.name === "string" ? input.name.trim() : "";
  const prompt = typeof input?.prompt === "string" ? input.prompt.trim() : "";
  if (!name) throw new HTTPException(400, { message: "A name is required." });
  if (!prompt) throw new HTTPException(400, { message: "A prompt is required." });
  return { name: name.slice(0, 100), prompt: prompt.slice(0, 20_000) };
}

export class TemplateStore {
  constructor(private readonly db: Database) {}

  list(): SummaryTemplate[] {
    const custom = this.db
      .query<TemplateRow, []>("SELECT id, name, prompt FROM summary_templates ORDER BY created_at")
      .all()
      .map((row) => ({ ...row, builtin: false }));
    return [...BUILTIN_TEMPLATES, ...custom];
  }

  get(id: string): SummaryTemplate {
    const builtin = BUILTIN_TEMPLATES.find((template) => template.id === id);
    if (builtin) return builtin;
    const row = this.db.query<TemplateRow, [string]>("SELECT id, name, prompt FROM summary_templates WHERE id = ?").get(id);
    if (!row) throw new HTTPException(404, { message: "Template not found" });
    return { ...row, builtin: false };
  }

  create(input: Partial<SummaryTemplateInput> | null): SummaryTemplate {
    const { name, prompt } = validate(input);
    const now = new Date().toISOString();
    const id = crypto.randomUUID().replaceAll("-", "");
    this.db
      .query("INSERT INTO summary_templates (id, name, prompt, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
      .run(id, name, prompt, now, now);
    return { id, name, prompt, builtin: false };
  }

  update(id: string, input: Partial<SummaryTemplateInput> | null): SummaryTemplate {
    if (this.get(id).builtin) throw new HTTPException(400, { message: "Built-in templates cannot be changed." });
    const { name, prompt } = validate(input);
    this.db
      .query("UPDATE summary_templates SET name = ?, prompt = ?, updated_at = ? WHERE id = ?")
      .run(name, prompt, new Date().toISOString(), id);
    return { id, name, prompt, builtin: false };
  }

  delete(id: string): void {
    if (this.get(id).builtin) throw new HTTPException(400, { message: "Built-in templates cannot be deleted." });
    this.db.query("DELETE FROM summary_templates WHERE id = ?").run(id);
  }
}
