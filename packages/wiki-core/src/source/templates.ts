/**
 * Built-in page templates. Titles/descriptions are localized by the app
 * (message keys `wiki.templates.<id>.*`); bodies are Markdown starters.
 */
export const wikiTemplateIds = [
  'blank',
  'how-to',
  'runbook',
  'meeting-notes',
  'decision-record',
] as const;
export type WikiTemplateId = (typeof wikiTemplateIds)[number];

const bodies: Record<WikiTemplateId, string> = {
  blank: '',
  'how-to': `## Goal

What the reader can do after following this guide.

## Before you start

- [ ] Access you need
- [ ] Tools to install

## Steps

1. First step.
2. Second step.
3. Check the result.

> [!TIP]
> Add a shortcut or a common pitfall here.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| | |
`,
  runbook: `> [!IMPORTANT]
> Owner: name. Escalation: channel or person.

## When to use this runbook

## Diagnose

\`\`\`bash
# commands to check the current state
\`\`\`

## Mitigate

1. Step.
2. Step.

## Verify

## Follow-up

- [ ] Write the incident note
`,
  'meeting-notes': `**Date:** \n**Attendees:** \n

## Agenda

1.

## Notes

## Decisions

## Action items

- [ ] Owner — task — due date
`,
  'decision-record': `**Status:** Proposed
**Date:**
**Deciders:**

## Context

What problem are we solving, and why now?

## Options

1. Option A — pros, cons.
2. Option B — pros, cons.

## Decision

## Consequences
`,
};

export function wikiTemplateBody(id: WikiTemplateId): string {
  return bodies[id];
}
