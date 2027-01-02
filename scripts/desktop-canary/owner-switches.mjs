// Actions compares strings without regard to case. Validate the raw values
// before choosing a source or granting access to the owner feed.
export function checkOwnerSwitches(env) {
  for (const key of [
    'CANARY_CLOCK_ENABLED',
    'CANARY_CLOCK',
    'CANARY_OWNER_ENABLED',
    'CANARY_OWNER_RECEIVER',
    'CANARY_FEED_REPLACE',
    'CANARY_FEED_BOOTSTRAP',
    'CANARY_OWNER_WITHDRAW_ENABLED',
  ]) {
    if (![undefined, '', 'false', 'true'].includes(env[key]))
      throw new Error(`Invalid ${key}: use lowercase true, false or empty`);
  }
  if (
    env.CANARY_OWNER_ENABLED === 'true' &&
    (env.CANARY_CLOCK_ENABLED === 'true') !== (env.CANARY_CLOCK === 'true')
  )
    throw new Error('Owner delivery must match the configured clock');
  if (
    env.CANARY_OWNER_ENABLED === 'true' &&
    (env.CANARY_OWNER_RECEIVER !== 'true' || env.CANARY_FEED_REPLACE !== 'true')
  )
    throw new Error('Incomplete owner delivery settings');
}

// GitHub fixes the value of every repository variable when a run starts, and a
// workflow token cannot read variables. This tag is the switch that a running
// job can read: while it exists, delivery is on.
export const DELIVERY_TAG = 'tags/switch/canary-owner-on';

/** Reads the switch now. A missing tag or any unclear answer stops delivery. */
export async function requireDelivery(read) {
  let answer;
  try {
    answer = await read('git/ref/' + DELIVERY_TAG);
  } catch {
    // Reported below like a missing tag.
  }
  if (answer?.ref === 'refs/' + DELIVERY_TAG) return;
  console.error('Owner delivery is switched off, or its switch is unreadable');
  throw new Error('Owner delivery is off');
}
