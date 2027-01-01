// The two lists that open the parent app's staging center to named accounts
// (apps/web/src/app/api/v1/partners/parent-partner.ts). The protected publish
// environment may hold them. Only api-core serves the parent routes, so only
// that Worker carries them, as secrets.
//
// Every api-core release writes what the environment holds at that moment. A
// list that is missing there is switched off, never taken over from an earlier
// version, and never stops a release. Nothing here prints or returns an
// account ID except the values for the upload itself.
const FAMILY = 'api-core';
export const PARENT_STAGING_LISTS = Object.freeze([
  'PARENT_PORTAL_TESTER_IDS',
  'PARENT_PORTAL_TEST_ACCOUNT_IDS',
]);
// A new version inherits every secret it does not name, so a list is switched
// off with an ID no account has. The app refuses an ID named twice, so each list
// has its own.
export const OFF = Object.freeze({
  PARENT_PORTAL_TESTER_IDS: '00000000-0000-0000-0000-000000000000',
  PARENT_PORTAL_TEST_ACCOUNT_IDS: 'ffffffff-ffff-ffff-ffff-ffffffffffff',
});
const MAX_ACCOUNTS = 5;
const ACCOUNT_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

/**
 * The lists the environment holds, removed from `env` so no child process
 * started afterwards inherits them. A faulty list switches both off, as in the app.
 */
export function parentStagingInput(env, warn = console.warn) {
  const lists = {};
  for (const name of PARENT_STAGING_LISTS) {
    const value = String(env[name] ?? '')
      .trim()
      .toLowerCase();
    delete env[name];
    if (value) lists[name] = value.split(',').map((id) => id.trim());
  }
  const ids = Object.values(lists).flat();
  if (
    ids.every((id) => ACCOUNT_ID.test(id)) &&
    new Set(ids).size === ids.length &&
    Object.values(lists).every((list) => list.length <= MAX_ACCOUNTS)
  )
    return Object.fromEntries(
      Object.entries(lists).map(([name, list]) => [name, list.join(',')])
    );
  warn('The parent staging lists are faulty. This release switches both off.');
  return {};
}

/** The lists among a version's bindings, as Cloudflare names them. */
export function boundParentStaging(family, bindings) {
  if (family !== FAMILY) return {};
  return Object.fromEntries(
    PARENT_STAGING_LISTS.filter((list) =>
      bindings.some(({ name }) => name === list)
    ).map((name) => [name, { name, type: 'secret_text' }])
  );
}

/**
 * What this upload writes: each list the environment holds, and OFF for one
 * that only an earlier version carries. `versions` are the serving version and
 * the latest upload, whose secrets the new version would inherit. Undefined
 * when there is nothing to write.
 */
export function admitParentStaging(family, versions, input) {
  if (family !== FAMILY) return undefined;
  const bound = boundParentStaging(
    family,
    versions.flatMap(({ resources }) => resources.bindings)
  );
  const names = PARENT_STAGING_LISTS.filter(
    (name) => input[name] || Object.hasOwn(bound, name)
  );
  if (names.length === 0) return undefined;
  return {
    bindings: Object.fromEntries(
      names.map((name) => [name, { name, type: 'secret_text' }])
    ),
    secrets: Object.fromEntries(
      names.map((name) => [name, input[name] || OFF[name]])
    ),
  };
}
