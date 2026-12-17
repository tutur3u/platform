// Bindings a strict publish may add beyond the serving version, keyed by
// Worker and binding name. Each entry is the exact uploaded binding shape
// (without its name and environment); any other binding, Worker, target or
// value stays refused as absent from the serving version.
export const STRICT_NEW_BINDINGS = Object.freeze({
  // The staff Day plan page reads Tasks over a service binding
  // (apps/roadmap/void.config.ts).
  'tuturuuu-roadmap': Object.freeze({
    ROADMAP_TASKS: Object.freeze({
      type: 'service',
      service: 'tuturuuu-tasks',
    }),
    ROADMAP_DAY_PLAN_URL: Object.freeze({
      type: 'plain_text',
      text: 'https://tuturuuu.com/tasks/api/v1/roadmap/day-plan',
    }),
  }),
  // The abuse guard and service identity added after the serving build
  // (apps/ai/void.config.ts).
  'tuturuuu-ai': Object.freeze({
    ABUSE_GUARD: Object.freeze({
      type: 'service',
      service: 'tuturuuu-abuse-guard',
      entrypoint: 'AbuseGuardEntrypoint',
    }),
    ABUSE_GUARD_FAMILIES: Object.freeze({
      type: 'plain_text',
      text: 'proxy',
    }),
    TUTURUUU_SERVICE_NAME: Object.freeze({
      type: 'plain_text',
      text: 'tuturuuu-ai',
    }),
  }),
  // The service identity and the BYOK switch added after the serving build
  // (apps/rewise/void.config.ts, scripts/ci/rewise-native-artifact.py). The
  // production build sets no AI_BYOK_ENABLED, so it publishes "false"; turning
  // BYOK on for Rewise is a reviewed change to this entry.
  'tuturuuu-rewise': Object.freeze({
    AI_BYOK_ENABLED: Object.freeze({
      type: 'plain_text',
      text: 'false',
    }),
    TUTURUUU_SERVICE_NAME: Object.freeze({
      type: 'plain_text',
      text: 'tuturuuu-rewise',
    }),
  }),
  // Public URLs the native build binds as plain text, absent from the
  // hand-uploaded serving version (apps/storefront/cloudflare/
  // native-profiles.json, production vars).
  'tuturuuu-storefront': Object.freeze({
    NEXT_PUBLIC_STOREFRONT_APP_URL: Object.freeze({
      type: 'plain_text',
      text: 'https://store.tuturuuu.com',
    }),
    NEXT_PUBLIC_SUPABASE_URL: Object.freeze({
      type: 'plain_text',
      text: 'https://nzamlzqfdwaaxdefwraj.supabase.co',
    }),
  }),
  // The abuse guard added after the serving build
  // (apps/git/cloudflare/deployment-profile.mjs).
  'tuturuuu-git': Object.freeze({
    ABUSE_GUARD: Object.freeze({
      type: 'service',
      service: 'tuturuuu-abuse-guard',
      entrypoint: 'AbuseGuardEntrypoint',
    }),
    ABUSE_GUARD_FAMILIES: Object.freeze({
      type: 'plain_text',
      text: 'proxy',
    }),
  }),
  // The service identity the native build sets after the hand-uploaded
  // serving build (scripts/ci/inventory-native-artifact.py, production
  // profile).
  'tuturuuu-inventory': Object.freeze({
    TUTURUUU_SERVICE_NAME: Object.freeze({
      type: 'plain_text',
      text: 'tuturuuu-inventory',
    }),
  }),
  // The abuse guard the native build binds after the serving build; it stays
  // inert while the build sets no ABUSE_GUARD_FAMILIES (apps/pay/
  // void.config.ts).
  'tuturuuu-pay': Object.freeze({
    ABUSE_GUARD: Object.freeze({
      type: 'service',
      service: 'tuturuuu-abuse-guard',
      entrypoint: 'AbuseGuardEntrypoint',
    }),
  }),
  // The canonical Web origin the workspace build binds as plain text, absent
  // from the hand-uploaded serving version (apps/workspace/cloudflare/
  // deployment-profile.mjs).
  'tuturuuu-workspace': Object.freeze({
    INTERNAL_WEB_API_ORIGIN: Object.freeze({
      type: 'plain_text',
      text: 'https://tuturuuu.com',
    }),
  }),
});

/**
 * Whether `binding`, absent from the serving version of `worker`, is an
 * allowed new binding: its Worker and name are listed, it targets the
 * production environment (or none), and its uploaded shape without unset
 * fields equals the listed one field for field.
 */
export function allowedNewBinding(
  worker,
  binding,
  allowances = STRICT_NEW_BINDINGS
) {
  if (typeof worker !== 'string' || !Object.hasOwn(allowances, worker))
    return false;
  const { name, environment, ...fields } = binding ?? {};
  if (typeof name !== 'string' || !Object.hasOwn(allowances[worker], name))
    return false;
  if (environment != null && environment !== 'production') return false;
  // cf reads back an unset field as null or omits it; both mean absent.
  const shape = Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value != null)
  );
  const allowed = allowances[worker][name];
  const keys = Object.keys(shape).sort();
  return (
    JSON.stringify(keys) === JSON.stringify(Object.keys(allowed).sort()) &&
    keys.every((key) => shape[key] === allowed[key])
  );
}
