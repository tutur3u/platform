import { z } from 'zod';

/**
 * Whether rooms run Parley scenarios as a live activity. When false the room
 * refuses every `parley.*` command and leaves the scenario out of every view,
 * and Meet does not list the activity. Deploy the realtime Worker before the
 * Meet app whenever toggling this flag on.
 */
export const MEET_LIVE_PARLEY_ENABLED: boolean = true;

export const LIVE_PARLEY_LIMITS = { roles: 16, briefing: 12000 } as const;

const id = z.uuid();
const text = (max: number) => z.string().trim().min(1).max(max);

export const liveParleyControllerSchema = z.enum(['human', 'ai', 'observer']);

/** The public part of a published scenario: never briefs or instructions. */
export const liveParleyScenarioSchema = z.object({
  title: text(200),
  category: text(80),
  briefing: z.string().trim().max(LIVE_PARLEY_LIMITS.briefing),
  roles: z
    .array(
      z.object({ name: text(100), controller: liveParleyControllerSchema })
    )
    .max(LIVE_PARLEY_LIMITS.roles)
    .refine(
      (roles) => new Set(roles.map(({ name }) => name)).size === roles.length,
      'Role names must be unique'
    ),
});

export const liveParleyCommandSchemas = [
  /** Presents a scenario to the room, or ends it with `null`. */
  z.object({
    kind: z.literal('parley.present'),
    scenario: liveParleyScenarioSchema.nullable(),
  }),
  /**
   * Takes a human role, or gives one up with `null`. It names the scenario on
   * the sender's screen, so a claim made for an earlier one is refused.
   */
  z.object({
    kind: z.literal('parley.claim'),
    scenarioId: id,
    role: text(100).nullable(),
  }),
] as const;

export const liveParleySnapshotSchema = z.object({
  scenario: liveParleyScenarioSchema.nullable(),
  /** Issued by the room per presented scenario. */
  scenarioId: id.nullable(),
  claims: z
    .array(z.object({ participantId: id, role: text(100) }))
    .max(LIVE_PARLEY_LIMITS.roles),
});

export type LiveParleyScenario = z.infer<typeof liveParleyScenarioSchema>;
export type LiveParleySnapshot = z.infer<typeof liveParleySnapshotSchema>;
export type LiveParleyCommand = z.infer<
  (typeof liveParleyCommandSchemas)[number]
>;
/** Stored state: the snapshot is public, so the room stores it as is. */
export type LiveParley = LiveParleySnapshot;

export const EMPTY_LIVE_PARLEY: LiveParley = {
  scenario: null,
  scenarioId: null,
  claims: [],
};

/** Commands any admitted participant may send; the rest need a manager. */
export const LIVE_PARLEY_PARTICIPANT_COMMANDS: ReadonlySet<string> = new Set([
  'parley.claim',
]);

/**
 * One Parley command against the room's stored scenario: the next state, the
 * same state when nothing changes, or the refusal to send back.
 */
export function applyLiveParley(
  state: LiveParley,
  command: LiveParleyCommand,
  participantId: string
): LiveParley | string {
  if (command.kind === 'parley.present') {
    // A new presentation is a new scenario: every claim starts over.
    if (command.scenario === null)
      return state.scenario === null ? state : EMPTY_LIVE_PARLEY;
    return {
      scenario: command.scenario,
      scenarioId: crypto.randomUUID(),
      claims: [],
    };
  }
  if (!state.scenario || !state.scenarioId)
    return 'activity_parley_unavailable';
  if (command.scenarioId !== state.scenarioId)
    return 'activity_parley_scenario_changed';
  const own = state.claims.find(
    (claim) => claim.participantId === participantId
  );
  if (command.role === null) {
    if (!own) return state;
    return {
      ...state,
      claims: state.claims.filter((claim) => claim !== own),
    };
  }
  if (own?.role === command.role) return state;
  const role = state.scenario.roles.find(({ name }) => name === command.role);
  if (!role) return 'activity_parley_role_not_found';
  if (role.controller !== 'human') return 'activity_parley_role_not_human';
  if (state.claims.some((claim) => claim.role === command.role))
    return 'activity_parley_role_taken';
  // Taking a role gives up the one held before.
  return {
    ...state,
    claims: [
      ...state.claims.filter((claim) => claim !== own),
      { participantId, role: command.role },
    ],
  };
}
