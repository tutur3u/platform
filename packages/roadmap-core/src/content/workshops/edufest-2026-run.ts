/**
 * EduFest 2026 workshop: the 45-minute run of show. Text lives in
 * messages/edufest-2026.{en,vi}.json (agenda.items). Readiness, owners and
 * fallbacks are staff-only and never part of this public package.
 */

export const RUN_STEPS = [
  's0',
  's1',
  's2',
  's3',
  's4',
  's5',
  's6',
  's7',
] as const;
export type RunStepId = (typeof RUN_STEPS)[number];

export const PRODUCTS = ['upskii', 'meet', 'tasks'] as const;
export type Product = (typeof PRODUCTS)[number];

export type Seat = 'everyone' | 'student' | 'teacher';

/** Who leads a step: the two speakers, or the floor crew at the doors. */
export const LEADS = ['phuc', 'cuong', 'crew'] as const;
export type Lead = (typeof LEADS)[number];

/** The two speakers, by their official names; roles live in the messages. */
export const SPEAKERS = [
  { id: 'phuc', name: 'Võ Hoàng Phúc' },
  { id: 'cuong', name: 'Nguyễn Mạnh Cường' },
] as const satisfies readonly { id: Lead; name: string }[];

export type RunStep = {
  id: RunStepId;
  /** Minutes from the session start (T0); doors open before it. */
  start: number;
  end: number;
  seat: Seat;
  /** First is the lead; on a handover step the lead passes to the second. */
  leads: readonly Lead[];
  products: readonly Product[];
  /** Where the class moves from one product to the next. */
  handover: { from: Product; to: Product } | null;
  /** Roadmap deliverables the step needs; empty when it needs no product. */
  deliverables: readonly string[];
};

const step = (
  id: RunStepId,
  [start, end]: [number, number],
  seat: Seat,
  leads: Lead[],
  products: Product[],
  deliverables: string[],
  handover: RunStep['handover'] = null
): RunStep => ({
  id,
  start,
  end,
  seat,
  leads,
  products,
  handover,
  deliverables,
});

/**
 * The room takes the class as students first (Upskii, then live in Meet),
 * flips to the teacher seat to see how it was built, asks its questions
 * while the meeting is still live, and ends with the follow-up in Tasks.
 */
export const RUN_OF_SHOW: readonly RunStep[] = [
  step('s0', [-20, 0], 'student', ['crew'], ['upskii'], ['shortener-workers']),
  step('s1', [0, 3], 'everyone', ['phuc'], [], []),
  step(
    's2',
    [3, 13],
    'student',
    ['cuong'],
    ['upskii'],
    ['upskii-ai-generators', 'upskii-quiz-sets']
  ),
  step(
    's3',
    [13, 18],
    'teacher',
    ['cuong'],
    ['upskii'],
    ['upskii-teaching-studio', 'upskii-ai-generators', 'upskii-quiz-sets']
  ),
  step(
    's4',
    [18, 20],
    'everyone',
    ['phuc'],
    ['upskii', 'meet'],
    [
      'upskii-account-linking',
      'upskii-integration-card',
      'settings-integrations-section',
      'meet-guest-join',
      'mira-owner-consent',
    ],
    { from: 'upskii', to: 'meet' }
  ),
  step(
    's5',
    [20, 34],
    'student',
    ['phuc'],
    ['meet', 'upskii'],
    [
      'meet-upskii-presenter',
      'meet-follow-me',
      'meet-classroom-quizzes',
      'meet-live-qa',
      'meet-live-transcripts',
    ]
  ),
  step(
    's6',
    [34, 40],
    'everyone',
    ['phuc', 'cuong'],
    ['meet'],
    ['meet-live-qa']
  ),
  step(
    's7',
    [40, 45],
    'teacher',
    ['phuc'],
    ['meet', 'tasks'],
    ['meet-auto-notes', 'meet-action-items-roundtrip'],
    { from: 'meet', to: 'tasks' }
  ),
];

export const SESSION_MINUTES = 45;

/** Local workshop time in ICT, relative to the 10:00 start. */
export function workshopTime(offset: number): string {
  const minutes = 10 * 60 + offset;
  const hour = Math.floor(minutes / 60);
  return `${String(hour).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}
