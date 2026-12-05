const EXCEPTIONS = 'scripts/check-satellite-api-catchall/exceptions.json';

function readExceptions(text, now) {
  if (text === null) return new Map();
  const { owner, task, expires, routes } = JSON.parse(text);
  const deadline = Date.parse(expires);
  if (
    typeof owner !== 'string' ||
    !owner.trim() ||
    !/^[A-Z]+-\d+$/.test(task) ||
    !Number.isFinite(deadline)
  ) {
    throw new Error(EXCEPTIONS + ' requires an owner, task and expiry.');
  }
  const entries = new Map();
  for (const [file, paths] of Object.entries(routes)) {
    if (
      !file.startsWith('apps/') ||
      !Array.isArray(paths) ||
      paths.length === 0 ||
      paths.some(
        (route) => typeof route !== 'string' || !route.startsWith('/api/')
      )
    ) {
      throw new Error(
        EXCEPTIONS + ' has an invalid route entry for ' + file + '.'
      );
    }
    entries.set(file, new Set(paths));
  }
  if (entries.size && now >= deadline) {
    throw new Error(
      EXCEPTIONS + ' expired at ' + expires + '. Resolve ' + task + '.'
    );
  }
  return entries;
}

function rejectStaleExceptions(entries) {
  const stale = [...entries]
    .filter(([, routes]) => routes.size)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(
      ([file, routes]) => '  ' + file + ': ' + [...routes].sort().join(', ')
    );
  if (stale.length) {
    throw new Error(
      EXCEPTIONS +
        ' contains stale route exceptions. Remove these entries:\n' +
        stale.join('\n')
    );
  }
}

module.exports = { EXCEPTIONS, readExceptions, rejectStaleExceptions };
