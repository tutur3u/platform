// The updater, download listing and history are projections of one R2 object.
export const PUBLICATION_KEY = 'current/publication.json';
/**
 * Every release stays in the history, so this lasts for two years of daily ones.
 * The Worker reads the whole object for each list and has 50 ms for it. A larger
 * limit needs another way to read it.
 */
export const MOST_RELEASES = 730;

const timestamp = (value) =>
  typeof value === 'string' &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;

export function decodePublication(text, app) {
  const state = JSON.parse(text);
  if (
    state.schema !== 1 ||
    state.history?.schema !== 1 ||
    state.history.app !== app ||
    !Array.isArray(state.history.releases) ||
    state.history.releases.length > MOST_RELEASES ||
    state.history.releases.some(
      (entry, index, entries) =>
        !Number.isSafeInteger(entry.build) ||
        entry.build < 1 ||
        typeof entry.version !== 'string' ||
        !/^[a-f0-9]{40}$/u.test(entry.source ?? '') ||
        (entry.withdrawn !== undefined && entry.withdrawn !== true) ||
        (index > 0 && entries[index - 1].build <= entry.build) ||
        !timestamp(entry.published)
    ) ||
    (state.latest !== null &&
      (state.latest?.app !== app ||
        !state.history.releases.some(
          (entry) =>
            entry.build === state.latest.build &&
            entry.version === state.latest.version &&
            entry.source === state.latest.commit &&
            entry.published === state.latest.published &&
            !entry.withdrawn
        ) ||
        state.feed?.currentRelease !== state.latest.version ||
        state.feed.releases?.[0]?.updateTo?.pub_date !==
          state.latest.published)) ||
    (state.latest === null && state.feed !== null)
  )
    throw new Error('Invalid desktop publication state');
  return state;
}

export async function servePublication(request, bucket, app, part, empty) {
  if (!['GET', 'HEAD'].includes(request.method)) return null;
  const headers = {
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json',
    'X-Content-Type-Options': 'nosniff',
  };
  try {
    const object = await bucket.get(PUBLICATION_KEY);
    if (!object) return null;
    const value = decodePublication(await object.text(), app)[part] ?? empty;
    return new Response(
      request.method === 'HEAD' || value == null ? null : JSON.stringify(value),
      { status: value == null ? 404 : 200, headers }
    );
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
