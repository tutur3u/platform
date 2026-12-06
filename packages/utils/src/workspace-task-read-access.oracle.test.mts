// @vitest-environment node
import {
  differs,
  type Observation,
  oracleProperty,
  pass,
} from '@tanstack/oracles';
import fc from 'fast-check';
import { canReadWorkspaceTasks } from './workspace-task-read-access.js';

/**
 * Law: a caller may read a workspace's tasks iff the workspace exists and
 * either it is personal and the caller created it, or it is not personal and
 * the caller has a workspace_members row there (any type, guests included).
 * A member row in someone else's personal workspace grants nothing, and
 * being a team workspace's creator without a member row grants nothing.
 * A workspace id names the same workspace in any letter case, as uuid does.
 * When a lookup that the decision needs fails, the check raises instead of
 * answering.
 */

type Failure = 'none' | 'workspaces' | 'workspace_members';
type Malformation = 'truncated' | 'extended' | 'non-hex' | 'empty' | 'slug';

const MAX_USERS = 4;
const MAX_TEAMS = 3;
const MAX_WORKSPACES = MAX_USERS + MAX_TEAMS;

/**
 * A generated history: primitive leaves only, so every history shrinks.
 * `resolve` reads it into a legal world, so no generated value is illegal.
 */
interface History {
  users: number;
  /** personalOwners[u]: user u owns a personal workspace (one at most). */
  personalOwners: boolean[];
  /** The creator of each team workspace, as a user number. */
  teamCreators: number[];
  /** memberFlags[w * MAX_USERS + u]: user u has a member row in workspace w. */
  memberFlags: boolean[];
  caller: number;
  target: {
    kind: 'workspace' | 'missing' | 'malformed';
    index: number;
    upperCase: boolean;
    malformation: Malformation;
  };
  failure: Failure;
}

interface AbstractWorkspace {
  personal: boolean;
  creator: number;
}

/** The legal world a history describes, in the model's own terms. */
interface World {
  workspaces: AbstractWorkspace[];
  members: Array<[number, number]>;
  caller: number;
  target:
    | { kind: 'workspace'; index: number; upperCase: boolean }
    | { kind: 'missing' }
    | { kind: 'malformed'; malformation: Malformation };
  failure: Failure;
}

interface Plan {
  world: World;
  callerId: string;
  wsIdArgument: string;
  workspaces: Array<{ id: string; personal: boolean; creator_id: string }>;
  members: Array<{ ws_id: string; user_id: string }>;
}

const userId = (index: number) =>
  `aaaaaaaa-0000-4000-8000-${String(index).padStart(12, '0')}`;
const workspaceId = (index: number) =>
  `bbbbbbbb-0000-4000-8000-${String(index).padStart(12, '0')}`;
// A well-formed uuid outside both id families above.
const MISSING_WORKSPACE_ID = 'cccccccc-0000-4000-8000-000000000000';

const MALFORMED: Record<Malformation, string> = {
  truncated: workspaceId(0).slice(0, -1),
  extended: `${workspaceId(0)}0`,
  'non-hex': `${workspaceId(0).slice(0, -1)}g`,
  empty: '',
  slug: 'personal',
};

const historyArbitrary: fc.Arbitrary<History> = fc.record({
  users: fc.integer({ min: 1, max: MAX_USERS }),
  personalOwners: fc.array(fc.boolean(), {
    minLength: MAX_USERS,
    maxLength: MAX_USERS,
  }),
  teamCreators: fc.array(fc.integer({ min: 0, max: MAX_USERS - 1 }), {
    maxLength: MAX_TEAMS,
  }),
  memberFlags: fc.array(fc.boolean(), {
    minLength: MAX_WORKSPACES * MAX_USERS,
    maxLength: MAX_WORKSPACES * MAX_USERS,
  }),
  caller: fc.integer({ min: 0, max: MAX_USERS - 1 }),
  target: fc.record({
    // Real workspaces carry most of the law, so they are drawn more often.
    kind: fc.constantFrom<History['target']['kind']>(
      'workspace',
      'workspace',
      'workspace',
      'missing',
      'malformed'
    ),
    index: fc.integer({ min: 0, max: MAX_WORKSPACES - 1 }),
    upperCase: fc.boolean(),
    malformation: fc.constantFrom<Malformation>(
      'truncated',
      'extended',
      'non-hex',
      'empty',
      'slug'
    ),
  }),
  failure: fc.constantFrom<Failure>(
    'none',
    'none',
    'none',
    'workspaces',
    'workspace_members'
  ),
});

/** Reads a history into a legal world: one personal workspace per owner. */
function world(history: History): World {
  const users = history.users;
  const workspaces: AbstractWorkspace[] = [];
  for (let u = 0; u < users; u++) {
    if (history.personalOwners[u])
      workspaces.push({ personal: true, creator: u });
  }
  for (const creator of history.teamCreators) {
    workspaces.push({ personal: false, creator: creator % users });
  }
  const members: Array<[number, number]> = [];
  for (let w = 0; w < workspaces.length; w++) {
    for (let u = 0; u < users; u++) {
      if (history.memberFlags[w * MAX_USERS + u]) members.push([w, u]);
    }
  }
  const t = history.target;
  let target: World['target'];
  if (t.kind === 'malformed') {
    target = { kind: 'malformed', malformation: t.malformation };
  } else if (t.kind === 'missing' || workspaces.length === 0) {
    target = { kind: 'missing' };
  } else {
    target = {
      kind: 'workspace',
      index: t.index % workspaces.length,
      upperCase: t.upperCase,
    };
  }
  return {
    workspaces,
    members,
    caller: history.caller % users,
    target,
    failure: history.failure,
  };
}

function resolve(history: History): Plan {
  const w = world(history);
  const target = w.target;
  let wsIdArgument: string;
  if (target.kind === 'workspace') {
    const id = workspaceId(target.index);
    wsIdArgument = target.upperCase ? id.toUpperCase() : id;
  } else if (target.kind === 'missing') {
    wsIdArgument = MISSING_WORKSPACE_ID;
  } else {
    wsIdArgument = MALFORMED[target.malformation];
  }
  return {
    world: w,
    callerId: userId(w.caller),
    wsIdArgument,
    workspaces: w.workspaces.map((ws, i) => ({
      id: workspaceId(i),
      personal: ws.personal,
      creator_id: userId(ws.creator),
    })),
    members: w.members.map(([ws, u]) => ({
      ws_id: workspaceId(ws),
      user_id: userId(u),
    })),
  };
}

type Decision = { allowed: boolean } | { raised: true };

/** The law, computed from the abstract world alone. */
function model(plan: Plan): Decision {
  const { world: w } = plan;
  const target = w.target;
  if (target.kind === 'malformed') return { allowed: false };
  if (w.failure === 'workspaces') return { raised: true };
  if (target.kind === 'missing') return { allowed: false };
  const workspace = w.workspaces[target.index];
  if (!workspace) return { allowed: false };
  if (workspace.personal) {
    return { allowed: workspace.creator === w.caller };
  }
  if (w.failure === 'workspace_members') return { raised: true };
  return {
    allowed: w.members.some(([ws, u]) => ws === target.index && u === w.caller),
  };
}

type StoredRow = Record<string, unknown>;

/** The admin client's reads, answered the way PostgREST answers them. */
function storeClient(plan: Plan) {
  const tables: Record<string, StoredRow[]> = {
    workspaces: plan.workspaces,
    workspace_members: plan.members,
  };
  return {
    from(table: string) {
      const rows = tables[table];
      if (!rows) throw new Error(`unexpected table ${table}`);
      let columns: string[] = [];
      const filters: Array<[string, unknown]> = [];
      const builder = {
        select(selection: string) {
          columns = selection.split(',').map((c) => c.trim());
          return builder;
        },
        eq(column: string, value: unknown) {
          filters.push([column, value]);
          return builder;
        },
        async maybeSingle() {
          if (plan.world.failure === table) {
            return { data: null, error: { message: `${table} unavailable` } };
          }
          const matches = rows.filter((row) =>
            filters.every(
              ([column, value]) =>
                typeof row[column] === 'string' &&
                typeof value === 'string' &&
                (row[column] as string).toLowerCase() === value.toLowerCase()
            )
          );
          if (matches.length > 1) {
            return { data: null, error: { message: 'multiple rows' } };
          }
          const [match] = matches;
          if (!match) return { data: null, error: null };
          for (const column of columns) {
            if (!(column in match)) {
              return { data: null, error: { message: `no column ${column}` } };
            }
          }
          return {
            data: Object.fromEntries(columns.map((c) => [c, match[c]])),
            error: null,
          };
        },
      };
      return builder;
    },
  };
}

async function observeDecision(
  plan: Plan,
  observe: (checkpoint: string, value: unknown) => void,
  decide: (plan: Plan) => Promise<boolean>
) {
  try {
    observe('decision', { allowed: await decide(plan) });
  } catch {
    observe('decision', { raised: true });
  }
}

const production = (plan: Plan) =>
  canReadWorkspaceTasks(
    storeClient(plan) as never,
    plan.callerId,
    plan.wsIdArgument
  );

const LAW = 'workspace task read law';

function reachedState(plan: Plan): string {
  const { world: w } = plan;
  const target = w.target;
  if (target.kind === 'malformed') return 'malformed id';
  if (w.failure === 'workspaces') return 'workspace lookup fails';
  if (target.kind === 'missing') return 'missing workspace';
  const workspace = w.workspaces[target.index];
  if (!workspace) return 'missing workspace';
  const member = w.members.some(
    ([ws, u]) => ws === target.index && u === w.caller
  );
  const creator = workspace.creator === w.caller;
  if (workspace.personal) {
    if (creator) return 'personal creator';
    return member ? 'personal legacy member' : 'personal stranger';
  }
  if (w.failure === 'workspace_members') return 'member lookup fails';
  if (member) {
    return target.upperCase ? 'team member, upper-case id' : 'team member';
  }
  return creator ? 'team creator without membership' : 'team non-member';
}

const STATES = [
  'personal creator',
  'personal legacy member',
  'personal stranger',
  'team member',
  'team member, upper-case id',
  'team non-member',
  'team creator without membership',
  'missing workspace',
  'malformed id',
  'workspace lookup fails',
  'member lookup fails',
] as const;

const CALLER = 0;
const OTHER = 1;

/**
 * A history built around `generated` that enters one declared state. The
 * caller is user 0 and the other user is user 1; the rest of the generated
 * world stays as drawn.
 */
function scenario(generated: History, state: (typeof STATES)[number]): History {
  const users = Math.max(generated.users, 2);
  const personalOwners = [...generated.personalOwners];
  let teamCreators = [...generated.teamCreators];
  const memberFlags = [...generated.memberFlags];
  let index = 0;
  const personalAt = (creator: number) => {
    personalOwners[creator] = true;
    index = personalOwners.slice(0, creator).filter(Boolean).length;
  };
  const teamAt = (creator: number) => {
    teamCreators = [creator, ...teamCreators].slice(0, MAX_TEAMS);
    index = personalOwners.slice(0, users).filter(Boolean).length;
  };
  const member = (user: number, present: boolean) => {
    memberFlags[index * MAX_USERS + user] = present;
  };
  let kind: History['target']['kind'] = 'workspace';
  let upperCase = false;
  let failure: Failure = 'none';
  switch (state) {
    case 'personal creator':
      personalAt(CALLER);
      member(CALLER, true);
      break;
    case 'personal legacy member':
      personalAt(OTHER);
      member(OTHER, true);
      member(CALLER, true);
      break;
    case 'personal stranger':
      personalAt(OTHER);
      member(CALLER, false);
      break;
    case 'team member':
      teamAt(OTHER);
      member(CALLER, true);
      break;
    case 'team member, upper-case id':
      teamAt(OTHER);
      member(CALLER, true);
      upperCase = true;
      break;
    case 'team non-member':
      teamAt(OTHER);
      member(CALLER, false);
      break;
    case 'team creator without membership':
      teamAt(CALLER);
      member(CALLER, false);
      break;
    case 'member lookup fails':
      teamAt(OTHER);
      member(CALLER, true);
      failure = 'workspace_members';
      break;
    case 'workspace lookup fails':
      teamAt(OTHER);
      member(CALLER, true);
      failure = 'workspaces';
      break;
    case 'missing workspace':
      kind = 'missing';
      break;
    case 'malformed id':
      kind = 'malformed';
      break;
  }
  return {
    users,
    personalOwners,
    teamCreators,
    memberFlags,
    caller: CALLER,
    target: { ...generated.target, kind, index, upperCase },
    failure,
  };
}

const flipDecision = (trace: ReadonlyArray<Observation>) =>
  trace.map((entry) =>
    entry.checkpoint === 'decision' && 'allowed' in (entry.value as object)
      ? {
          ...entry,
          value: { allowed: !(entry.value as { allowed: boolean }).allowed },
        }
      : entry
  );

oracleProperty({
  id: 'workspace-task-read-access',
  law: {
    statement:
      'For every workspace id and caller, canReadWorkspaceTasks admits exactly when the workspace exists and is either personal and created by the caller, or not personal with a workspace_members row for the caller (any type). It denies a malformed or missing id, ignores letter case in the id, and raises when a lookup the decision needs fails.',
    authority:
      'Security Desk Addendum 1 (RA-TASKRPC-20261206): personal workspaces are creator-only, other workspaces admit any member type; review F1 (2026-12-06) requires the same rule before service-role task reads.',
    limits:
      'Judges the helper against a PostgREST-shaped stand-in for the admin client; it does not exercise row-level security, the SQL RPCs, or route wiring, which pgTAP and route tests cover. Ids are generated from fixed families, and caller ids are lower case as auth issues them.',
  },
  histories: {
    arbitrary: historyArbitrary,
    runs: 300,
    fixedSeeds: [20261206, 7],
    states: [...STATES],
    constructed: STATES.map((state) => ({
      name: state,
      enters: [state],
      build: (generated: History) => scenario(generated, state),
    })),
  },
  resolve,
  model: (plan) => model(plan),
  reached: (plan) => [reachedState(plan)],
  driver: (plan, observe) => observeDecision(plan, observe, production),
  check: (_plan, observations, expected) => {
    const decisions = observations.filter((o) => o.checkpoint === 'decision');
    return (
      differs('decision', LAW, decisions.length, 1, 'one decision per call') ??
      differs('decision', LAW, decisions[0]?.value, expected) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'a flipped decision is rejected',
      law: LAW,
      history: { constructed: 'personal legacy member' },
      corrupt: (trace) => flipDecision(trace),
    },
    {
      name: 'membership alone opens a personal workspace',
      law: LAW,
      history: { constructed: 'personal legacy member' },
      driver: (plan, observe) =>
        observeDecision(plan, observe, async (p) =>
          p.members.some(
            (m) =>
              m.ws_id === p.wsIdArgument.toLowerCase() &&
              m.user_id === p.callerId
          )
        ),
    },
    {
      name: 'the creator opens a team workspace without membership',
      law: LAW,
      history: { constructed: 'team creator without membership' },
      driver: (plan, observe) =>
        observeDecision(plan, observe, async (p) =>
          p.workspaces.some(
            (w) =>
              w.id === p.wsIdArgument.toLowerCase() &&
              w.creator_id === p.callerId
          )
        ),
    },
    {
      name: 'a failed member lookup reads as a denial',
      law: LAW,
      history: { constructed: 'member lookup fails' },
      driver: (plan, observe) =>
        observeDecision(plan, observe, async (p) =>
          production(p).catch(() => false)
        ),
    },
  ],
  owns: ['src/workspace-task-read-access.ts#canReadWorkspaceTasks'],
});
