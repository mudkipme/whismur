import type { Database } from "bun:sqlite";
import { HTTPException } from "hono/http-exception";
import type { SummaryTemplate, SummaryTemplateInput } from "@whismur/shared";

const BUILTIN_TEMPLATES: SummaryTemplate[] = [
  {
    id: "builtin:summary",
    name: "Smart notes",
    builtin: true,
    prompt: `Create thorough, well-structured Markdown notes.

## Overview
2–4 sentences summarizing the context, main purpose, and key outcome.

## Key Takeaways
- 4–8 high-signal bullets with **bold lead-ins** capturing the core facts, conclusions, or insights.

## Detailed Notes
Group the substance by theme using ### subheadings (not a chronological recap). Synthesize key arguments, reasoning, concrete numbers, dates, names, examples, and trade-offs.

## Decisions
- Finalized decisions or conclusions with brief rationale. (Omit if none.)

## Action Items
- [ ] Concrete next step — owner, deadline (omit owner or deadline when unstated; omit section if none).

## Open Questions & Follow-ups
- Unresolved questions, blockers, or deferred topics. (Omit if none.)

Omit empty sections, avoid repetition, and never invent facts, owners, deadlines, or speaker identities.`,
  },
  {
    id: "builtin:meeting",
    name: "Meeting minutes",
    builtin: true,
    prompt: `Create actionable Markdown meeting minutes.

## Executive Summary
2–4 sentences covering the objective, core topics, and alignment reached.

## Participants
- Speakers and their explicitly stated names or roles. (Omit if none are named in the recording.)

## Key Decisions
- Finalized decisions with rationale and agreed constraints. (Omit if none.)

## Discussion by Topic
Group by agenda item or theme using ### subheadings. Under each, capture proposals, supporting data/metrics, concerns or trade-offs, and current resolution.

## Action Items
- [ ] Concrete task starting with a verb — owner, deadline (omit owner or deadline when unstated; omit section if none).

## Risks, Blockers & Open Questions
- Unresolved issues, dependencies, or items deferred to later. (Omit if none.)

Distinguish finalized decisions from proposals. Keep concrete figures and timelines; omit empty sections and never invent owners or unnamed speaker identities.`,
  },
  {
    id: "builtin:lecture",
    name: "Lecture notes",
    builtin: true,
    prompt: `Turn this lecture, talk, or training recording into structured, high-yield study notes.

## Topic & Core Thesis
- **Subject:** Main topic and learning goals in 1–2 sentences.
- **Central Takeaway:** Overarching lesson or argument.

## Concept Breakdown
Organize logically by concept or module using ### subheadings. Include clear explanations, mechanisms, formulas or methods, comparisons, and the speaker's examples or case studies.

## Key Terms
- **Term:** Concise definition as presented by the speaker. (Omit if none.)

## Key Insights & Applications
- Core principles, nuances, pitfalls, or practical applications emphasized.

## Review Questions
- 3–5 self-test questions grounded strictly in the covered material.

Preserve exact terminology, numbers, and examples. Omit empty sections and do not add outside knowledge unsupported by the recording.`,
  },
  {
    id: "builtin:interview",
    name: "Interview",
    builtin: true,
    prompt: `Synthesize this interview, podcast, or user-research conversation into a structured report.

## Overview
- **Context & Objective:** Purpose and core subject of the conversation.
- **Participants:** Who is speaking and any explicitly stated roles or background. (Omit if unstated.)

## Themes & Q&A
Group by topic using ### subheadings. Capture the core questions explored, substantive answers, reasoning, concrete stories or examples, and expressed priorities or stances.

## Key Insights, Pain Points & Needs
- Key findings, recurring frustrations, motivations, and concrete metrics shared.

## Notable Quotes
- 2–5 short verbatim excerpts capturing key stances, with speaker attribution when known. (Omit if none stand out.)

## Follow-up Areas
- Unanswered questions or threads worth probing next. (Omit if none.)

Stay objective, distinguish questions from answers, omit empty sections, and never invent participant identities.`,
  },
  {
    id: "builtin:memo",
    name: "Voice memo",
    builtin: true,
    prompt: `Organize this personal voice memo or brainstorm into clean, coherent Markdown notes.

## Core Idea
1–2 sentences distilling the main thought, goal, or reason for the memo.

## Structured Thoughts
Group scattered or non-linear remarks into clear bullets with **bold lead-ins**. Remove rambling and repetition while keeping all specific details, ideas, and nuances.

## Tasks & Reminders
- [ ] Concrete to-dos, reminders, or follow-ups mentioned. (Omit if none.)

## Open Threads
- Unfinished ideas or questions to revisit later. (Omit if none.)

Preserve the speaker's intent and details without adding outside advice or inventing commitments. Omit empty sections.`,
  },
  {
    id: "builtin:actions",
    name: "Action items",
    builtin: true,
    prompt: `Extract every task, commitment, follow-up, and deadline mentioned in the recording.

## Action Items
- [ ] Concrete task starting with a verb — owner, deadline (omit owner or deadline when unstated).
Group tasks under ### subheadings by owner when owners are known. If nothing actionable was stated, say so in one sentence.

## Decisions & Dependencies
- Agreed commitments, blockers, or conditions affecting these tasks. (Omit if none.)

Include only commitments or next steps actually stated in the recording. Omit empty sections and never invent owners, deadlines, or speaker identities.`,
  },
  {
    id: "builtin:brief",
    name: "Brief",
    builtin: true,
    prompt: `Create a fast, high-signal executive brief.

## TL;DR
- 3–5 crisp bullets summarizing what happened and why it matters.

## Key Facts & Decisions
- Essential numbers, facts, and finalized decisions only. (Omit if none.)

## Action Items
- [ ] Concrete next step — owner, deadline (omit owner or deadline when unstated; omit section if none).

Keep it short and scannable while preserving essential specifics. Omit empty sections and never invent facts, owners, deadlines, or speaker identities.`,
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
