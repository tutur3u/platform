// Rotation facts per shared secret, printed by
// `node scripts/ci/shared-secret.mjs plan <secret> <environment> [scope]`.
// Each entry records whether the verifier accepts more than one value, where
// the current value can be read (if anywhere), the no-outage order, what users
// notice, and consumers outside the target table. Names and facts only.

// Cloudflare serves tuturuuu.com and rollback means a previous Cloudflare
// version; every destination is a Worker secret.

// The app-coordination chain, rolled out through its accept-only slot. See
// apps/docs/build/devops/app-coordination-secret-rollout.mdx.
const COORDINATION_ORDER = Object.freeze([
  'Mint APP_COORDINATION_TOKEN_NEXT_SECRET with shared-secret-write (every satellite and web Worker, accept-only).',
  'Smoke: sign in from Web into two satellites and exchange one app token.',
  'Write APP_COORDINATION_TOKEN_SIGNER=next with shared-secret-write; satellites first, Web last.',
  'Wait for the longest old-key token life: at least 24 h while simulated-order tokens can be signed by this chain (access tokens default to 8 h).',
  'Disable the SUPABASE_* fallback on every runtime that still resolves it (APP_COORDINATION_TOKEN_DISABLE_SUPABASE_FALLBACK=1); this tooling does not write that flag.',
  'Read back names and types (`verify` for both names), then smoke again. A readback cannot prove which literal the signer holds.',
]);

const COORDINATION_FACTS = Object.freeze({
  source: 'none readable (Worker secret)',
  order: COORDINATION_ORDER,
  impact:
    'Access tokens default to 8 h (24 h maximum); simulated-order tokens last 24 h; signed access tokens set their own life (Nova challenge access up to 7 days). Browser refresh tokens last 30 days (90 maximum) and CLI refresh tokens 90 days: one that has not been re-issued when its key leaves the chain needs a new sign-in. Unsubscribe links have no expiry, so sent or queued links signed only by a SUPABASE_* fallback stop working at the fallback step.',
  outOfReach:
    'the GitHub secret that lettin republishes as the current signer, and the one worlds sends only on its first upload; the paused Rust backend; any host of a listed app that its Worker does not serve. Never run during a publish round.',
});

export const ROTATION = Object.freeze({
  APP_COORDINATION_TOKEN_NEXT_SECRET: {
    ...COORDINATION_FACTS,
    dualAccept:
      'yes: this is the accept-only slot. It verifies and does not sign until APP_COORDINATION_TOKEN_SIGNER=next. Minting is refused once any target binds that switch.',
  },
  APP_COORDINATION_TOKEN_SIGNER: {
    ...COORDINATION_FACTS,
    dualAccept:
      'yes through the slot: `next` signs with the slot and keeps the current chain accepted. `next` is refused until every target holds the slot and every verifier reads it; `current` is always accepted and is the rollback.',
  },
  ABUSE_GUARD_SECRET: {
    dualAccept:
      'yes on the verifier: tuturuuu-abuse-guard reads ABUSE_GUARD_SECRETS as a comma list (current first). The mint writes a single value, so no overlap is kept.',
    source: 'none readable (Worker secret)',
    order: ['Mint with shared-secret-write (guard + web Workers in one job).'],
    impact:
      'Between the guard write and each web Worker write (seconds, one job), signed guard calls from a not-yet-written Worker are rejected: most families fail open to the local limiter; the replay family fails closed, so a CLI or app-coordination refresh in that window fails and is retried. ±60 s signature skew.',
  },
  WEB_MULTI_ACCOUNT_SESSION_SECRET: {
    dualAccept: 'no: one key derives the device-cookie HMAC and vault keys.',
    source: 'none readable (Worker secret)',
    order: [
      'Mint with shared-secret-write once every web Worker that serves the account routes is opted in, so all of them switch in one job.',
    ],
    impact:
      'Every saved/linked account in the multi-account switcher is dropped (device cookie and vault no longer verify); users stay signed in to their current account and must re-add the others. Workers holding different values drop them on each hop, so never write a subset.',
  },
  ABUSE_GUARD_KEY_PEPPER: {
    dualAccept:
      'no: a single client-side HMAC pepper for bucket keys (the guard Worker never sees it).',
    source: 'none readable (Worker secret)',
    order: ['Mint with shared-secret-write (cms/nova/rewise + web Workers).'],
    impact:
      'All rate-limit, quota and replay-fence buckets restart from zero; old Durable Object rows expire by TTL. While consumers disagree, one subject is counted in separate buckets per app. Nothing fails outright.',
  },
  ABUSE_GUARD_KEY_PEPPER_NATIVE_WORKERS: {
    dualAccept:
      'no: a single client-side HMAC pepper for bucket keys (the guard Worker never sees it).',
    source: 'none readable (Worker secret)',
    order: [
      'Confirm the six native Workers (mail, calendar, finance, contacts, ai, inventory) are live with ABUSE_GUARD bound, then mint with shared-secret-write.',
    ],
    impact:
      'Only the six native Workers (mail, calendar, finance, contacts, ai, inventory) receive this pepper; cms/nova/rewise and web-vinext Workers (including api-core) are untouched. Proxy-family buckets on all six Workers (plus ratelimit and integrity buckets on inventory) restart from zero; old Durable Object rows expire by TTL. Nothing fails outright.',
  },
  CLOUDFLARE_COORDINATION_TOKEN: {
    dualAccept: 'no: tuturuuu-coordination checks one COORDINATION_TOKEN.',
    source: 'none readable (Worker secret)',
    order: [
      'Mint with shared-secret-write (coordination + infrastructure and calendar senders + web Workers in one job).',
    ],
    impact:
      'Between the coordination write and each sender write (seconds, one job), that sender fails closed: MFA authenticator registration and reset, web device MFA and calendar meeting requests answer 503, and internal-account MFA-policy and password-recovery requests answer 500.',
  },
  MASTERMIND_STORE_TOKEN: {
    dualAccept:
      'yes on the verifier: MASTERMIND_STORE_TOKENS is a comma list. The mint writes a single value, so no overlap is kept.',
    source:
      'operator Keychain copy tuturuuu/mastermind-store/<NAME> on the store operator Mac (not on every host)',
    order: [
      'Preferred: copy the Keychain value to the web Workers with `write workers MASTERMIND_STORE_TOKEN production web` (operator run). No rotation.',
      'Otherwise mint with shared-secret-write; update the Keychain copy.',
    ],
    impact:
      'Mint only: fleet and push-event routes on a not-yet-written web Worker answer 503 for the seconds of the job; the phone keeps its last snapshot with a refresh warning; push events retry.',
  },
  MASTERMIND_SHIP_CHECK_TOKEN: {
    dualAccept:
      'no: Cron Control compares one bearer; the mint writes both sides in one run.',
    source: 'none outside the Workers: shared-secret-write mints it',
    order: [
      'Mint with shared-secret-write (Cron Control and the web Workers in one run).',
    ],
    impact:
      'Mastermind Ship Check now answers failed for the seconds between the two writes; the two-minute collector is unaffected.',
  },
  CRON_CONTROL_RELAY_TOKEN: {
    dualAccept:
      'no: Cron Control compares one relay bearer; the mint writes both sides in one run.',
    source: 'none outside the Workers: shared-secret-write mints it',
    order: [
      'Mint with shared-secret-write (Cron Control and the api-core web Worker in one run).',
    ],
    impact:
      'The operator job listing and resume on Web answer 502 or 404 for the seconds between the writes; no scheduled job is affected. The writes run in order and stop at the first failure: re-dispatch shared-secret-write for this secret, which mints one new value for both sides.',
  },
  CRON_SECRET_INFRASTRUCTURE: {
    dualAccept:
      'no: Admin and Calendar each compare one CRON_SECRET; the mint writes Cron Control, Admin and Calendar in one run.',
    source: 'none outside the Workers: shared-secret-write mints it',
    order: [
      'Mint with shared-secret-write (Cron Control, Admin and Calendar in one run).',
    ],
    impact:
      'Admin and Calendar cron requests answer 401 for the seconds between the writes; the next Cron Control slot retries. The writes run in order and stop at the first failure, so a partial run leaves later targets on the old value and their cron requests keep answering 401: re-dispatch shared-secret-write for this secret, which mints one new value for all three. Any caller outside Cron Control that still holds the old value fails after a rotation; Calendar smart scheduling has no other caller while Vercel deployments are disabled.',
  },
  MEET_REALTIME_TOKEN_SECRET: {
    dualAccept: 'no: a bare HMAC with one secret on every issuer and verifier.',
    source:
      'GitHub environment secret MEET_REALTIME_TOKEN_SECRET in meet-cloudflare-production (the one the meet deploy uses while MEET_DEDICATED_PRODUCTION_ENV_READY is true)',
    order: [
      'Copy the GitHub-held value to the web Workers (scope web). No rotation.',
    ],
    impact:
      'Copy: none. A rotation would also need both meet GitHub environments updated (the next meet/parley deploy republishes from them) and would fail in-flight join tokens (10 min), live/ticket tokens (60-120 s), drop guests (12 h cookie) and change deterministic form response ids.',
  },
  CRON_CONTROL_DELIVERY_TOKEN: {
    dualAccept:
      'no slot; the web route also accepts CRON_SECRET and SUPABASE_SECRET_KEY.',
    source: 'repository secret CRON_CONTROL_DELIVERY_TOKEN',
    order: [
      'Copy the GitHub-held value to the web Workers (scope web). No rotation.',
    ],
    impact:
      'Copy: none. A rotation must also update the repository secret (the cron-control deploy republishes it) and delays immediate notifications until both sides match.',
  },
  TUTURUUU_DEVBOX_CONTROL_TOKEN: {
    dualAccept:
      'no: tuturuuu-devbox-control checks one DEVBOX_CONTROL_INTERNAL_TOKEN.',
    source: 'repository secret DEVBOX_CONTROL_INTERNAL_TOKEN',
    order: [
      'Copy the GitHub-held value to the web Workers (scope web). No rotation.',
    ],
    impact:
      'Copy: none. A rotation must also update the repository secret and the learn/storage senders; failures only slow devbox wake-ups (runners poll).',
  },
  MASTERMIND_FLEET_PUBLISHER_SECRET: {
    dualAccept: 'yes: MASTERMIND_FLEET_PUBLISHER_SECRET_NEXT.',
    source:
      'publisher host file ~/.local/share/fleet-sync/publisher-secret (mode 0600) on the orchestrator Mac',
    order: [
      'Copy: on the publisher host, pipe the file to `write workers MASTERMIND_FLEET_PUBLISHER_SECRET production web`.',
      'If the file is unavailable: set the new value as _NEXT on the web Workers, switch the publisher, then promote.',
    ],
    impact:
      'Copy: none. Mismatch: publishes are rejected and the phone fleet view goes stale (warning after 5 min).',
  },
  MASTERMIND_PUSH_HMAC_SECRET: {
    dualAccept:
      'yes: MASTERMIND_PUSH_HMAC_SECRET_NEXT (four-step procedure in mastermind-push-events).',
    source: 'the external push hub configuration (not in this repository)',
    order: [
      'Copy from the hub configuration to the web Workers (operator run, scope web).',
      'If unavailable: follow the _NEXT procedure on the web Workers.',
    ],
    impact: 'Mismatch: owner push notifications are not delivered (401).',
  },
});

export function formatRotationPlan(plan) {
  const facts = ROTATION[plan.secret];
  const lines = [
    `${plan.secret} (${plan.environment}, mode ${plan.mode}, scope ${plan.scope})`,
  ];
  for (const worker of plan.workers)
    lines.push(`  ${worker.group} ${worker.name}: ${worker.binding}`);
  for (const { worker, source } of plan.blockers ?? [])
    lines.push(
      `blocks next: ${worker} deployed version not yet shown to resolve the slot (${source})`
    );
  for (const { worker, floor } of plan.slotFloors ?? [])
    lines.push(
      `slot floor: ${plan.mode === 'switch' ? 'next' : 'the mint'} is refused unless ${worker} serves its newest version, released from a commit containing ${floor.slice(0, 10)}`
    );
  for (const { worker, reason } of plan.deferred ?? [])
    lines.push(
      `deferred: ${worker} holds the slot but keeps signing with current (${reason}); retiring current and strict wait until it is switched`
    );
  for (const worker of plan.unrouted ?? [])
    lines.push(
      `unrouted: ${worker} holds no slot; next is refused while it is reachable or binds a secret`
    );
  for (const { worker, floor, account, proof } of plan.webDelegated ?? [])
    lines.push(
      `web-delegated: ${worker} holds no slot; next is refused unless its one serving build contains ${floor.slice(0, 10)}${proof === 'build-info' ? ` (read from build-info: account ${account.slice(0, 8)} is outside the switch token)` : ''}`
    );
  if (plan.workers.every((worker) => worker.group !== 'web'))
    lines.push(
      '  (no web Worker activated: mark it activated in apps/web/cloudflare/vinext/families.json)'
    );
  if (facts) {
    lines.push(`dual-accept: ${facts.dualAccept}`);
    lines.push(`readable source: ${facts.source}`);
    facts.order.forEach((step, index) =>
      lines.push(`step ${index + 1}: ${step}`)
    );
    lines.push(`users notice: ${facts.impact}`);
    if (facts.outOfReach) lines.push(`also update: ${facts.outOfReach}`);
  }
  return lines.join('\n');
}
