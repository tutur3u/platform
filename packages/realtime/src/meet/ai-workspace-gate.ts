export const MEET_AI_DISABLED_ENV = 'MEET_AI_DISABLED';
export const MEET_AI_KILL_SWITCH_ENV = 'MEET_AI_KILL_SWITCH';
export const MEET_AI_WORKSPACE_DENYLIST_ENV = 'MEET_AI_DISABLED_WORKSPACE_IDS';

export const MEET_AI_PROTECTED_WORKSPACES_ENV =
  'MEET_AI_PROTECTED_WORKSPACE_IDS';

/** Easy Center is never a Meet AI workspace. */
export const EASY_CENTER_WORKSPACE_ID = '42529372-c669-4833-bb32-2cab1f4ffd83';

export type MeetAiGateEnv = object | null | undefined;

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

function binding(env: MeetAiGateEnv, name: string): unknown {
  return env && Object.hasOwn(env, name) ? Reflect.get(env, name) : undefined;
}

function workspaceIds(raw: string) {
  return raw
    .split(/[\s,]+/)
    .map((id) => id.toLowerCase())
    .filter(Boolean);
}

const warned = new Set<string>();
/** One log line per distinct misconfiguration per isolate; never logs ids. */
function warnOnce(reason: string) {
  if (warned.has(reason)) return;
  warned.add(reason);
  console.warn(
    `[meet-ai-gate] ${reason}; Meet AI is denied for every workspace`
  );
}

/** Test hook: forget which misconfigurations were already logged. */
export function resetMeetAiGateWarnings() {
  warned.clear();
}

/**
 * Emergency shutdown and protected-tenant controls apply to Meet and Parley.
 * Accept only canonical database UUIDs, never normalize a request identity.
 */
export function isMeetAiHardDenied(
  wsId: string | null | undefined,
  env: MeetAiGateEnv
) {
  if (env && Object.hasOwn(env, MEET_AI_KILL_SWITCH_ENV)) return true;
  const disabled = binding(env, MEET_AI_DISABLED_ENV);
  if (disabled !== 'false' && disabled !== '0') return true;
  const id = typeof wsId === 'string' ? wsId : '';
  if (id.length !== 36 || !UUID.test(id)) return true;
  if (id === EASY_CENTER_WORKSPACE_ID) return true;
  const protectedRaw = binding(env, MEET_AI_PROTECTED_WORKSPACES_ENV);
  if (typeof protectedRaw !== 'string') return true;
  const protectedIds = workspaceIds(protectedRaw);
  if (!protectedIds.length || protectedIds.some((entry) => !UUID.test(entry)))
    return true;
  return protectedIds.includes(id);
}

export function passesMeetAiOperatorControls(
  wsId: string | null | undefined,
  env: MeetAiGateEnv
) {
  if (isMeetAiHardDenied(wsId, env)) return false;
  const id = typeof wsId === 'string' ? wsId : '';

  const denied = binding(env, MEET_AI_WORKSPACE_DENYLIST_ENV);
  if (denied !== undefined) {
    if (typeof denied !== 'string') {
      warnOnce(`${MEET_AI_WORKSPACE_DENYLIST_ENV} is not a string`);
      return false;
    }
    const ids = workspaceIds(denied);
    if (ids.some((entry) => !UUID.test(entry))) {
      warnOnce(`${MEET_AI_WORKSPACE_DENYLIST_ENV} contains a non-UUID entry`);
      return false;
    }
    if (ids.includes(id)) return false;
  }

  return true;
}
