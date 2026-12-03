import type { DocsListItem } from '../../../../apps/docs-app/src/app/[locale]/(dashboard)/[wsId]/_lib/queries';

// QA-style fixture data only: no real people, meetings or workspaces.
const NOW = Date.now();
const ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();
const qa = (n: number) => ({ user_id: `qa-${n}`, full_name: `QA Member ${n}` });

const doc = (...blocks: unknown[]) => ({ type: 'doc', content: blocks });
const h = (text: string, level = 1) => ({
  type: 'heading',
  attrs: { level },
  content: [{ type: 'text', text }],
});
const p = (text: string) => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});

export const FIXTURE_NOW = NOW;

export const documents: DocsListItem[] = [
  {
    id: 'd1',
    name: 'Q1 launch plan',
    content: doc(
      h('Q1 launch plan'),
      p(
        'Goals, owners and dates for the first release window, with the open risks we still need to close before the freeze.'
      )
    ),
    is_public: false,
    created_at: ago(120),
    updated_at: ago(1),
    owner: qa(1),
    owner_is_viewer: true,
  },
  {
    id: 'd2',
    name: 'Untitled meeting',
    content: doc(
      h('Design review: onboarding'),
      p(
        'Agreed to drop the second step and keep the workspace picker on one screen.'
      )
    ),
    is_public: false,
    created_at: ago(3),
    updated_at: ago(2),
    owner: qa(2),
    owner_is_viewer: false,
    source: 'meeting',
  },
  {
    id: 'd3',
    name: 'Untitled meeting',
    content: doc(
      p('Quick sync about the import flow and the release checklist.')
    ),
    is_public: false,
    created_at: ago(26),
    updated_at: ago(25),
    owner: qa(1),
    owner_is_viewer: true,
    source: 'meeting',
  },
  {
    id: 'd8',
    name: 'Weekly platform sync',
    content: doc(p('Release train status, blockers and owners for the week.')),
    is_public: false,
    created_at: ago(50),
    updated_at: ago(48),
    owner: qa(3),
    owner_is_viewer: false,
    source: 'meeting',
  },
  {
    id: 'd9',
    name: 'Untitled meeting',
    content: doc(p('A personal doc that only borrows the default name.')),
    is_public: false,
    created_at: ago(60),
    updated_at: ago(58),
    owner: qa(1),
    owner_is_viewer: true,
    source: null,
  },
  {
    id: 'd4',
    name: 'Support playbook',
    content: doc(
      h('Support playbook'),
      p(
        'How we triage, reply and escalate tickets across Docs, Meet and Calendar.'
      )
    ),
    is_public: true,
    created_at: ago(400),
    updated_at: ago(30),
    owner: qa(3),
    owner_is_viewer: false,
  },
  {
    id: 'd5',
    name: 'Untitled meeting',
    content: doc(),
    is_public: false,
    created_at: ago(80),
    updated_at: ago(79),
    owner: qa(2),
    owner_is_viewer: false,
    source: 'meeting',
  },
  {
    id: 'd6',
    name: 'Hiring loop notes',
    content: doc(
      p(
        'Interview rubric, panel order and the take-home brief for the platform role.'
      )
    ),
    is_public: false,
    created_at: ago(900),
    updated_at: ago(500),
    owner: qa(1),
    owner_is_viewer: true,
  },
  {
    id: 'd7',
    name: 'Brand voice',
    content: doc(
      h('Brand voice'),
      p('Short, warm and specific. Prefer verbs over adjectives.')
    ),
    is_public: true,
    created_at: ago(1500),
    updated_at: ago(1200),
    owner: qa(4),
    owner_is_viewer: false,
  },
];

export const editorDocument = {
  id: 'd1',
  name: 'Q1 launch plan',
  is_public: false,
  created_at: ago(120),
  content: doc(
    p('Goals, owners and dates for the first release window.'),
    h('Goals', 2),
    p(
      'Ship the new Docs home and editor to every workspace, keep autosave and live editing unchanged, and measure how quickly people find a doc.'
    ),
    h('Timeline', 2),
    p(
      'Design review this week, implementation next week, then a staged rollout behind the existing Sorbet setting.'
    ),
    h('Milestones', 3),
    p('Mocks approved. List page. Editor page. Docs page updated.'),
    h('Risks', 2),
    p(
      'Meeting docs without a heading still need a better name; last-editor data is not stored yet.'
    ),
    h('Open questions', 2),
    p(
      'Should meeting docs link back to their meeting? Should the outline show level 4 headings?'
    )
  ),
};

/** A meeting doc that still has Meet's stored default name. */
export const meetingEditorDocument = {
  id: 'd5',
  name: 'Untitled meeting',
  is_public: false,
  created_at: ago(80),
  source: 'meeting' as const,
  content: doc(p('Notes from the call.')),
};
