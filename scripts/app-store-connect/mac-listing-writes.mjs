// Every App Store Connect write the macOS listing tool may send. Anything
// else, including a review submission, throws before it reaches Apple.

const ID = '(?!\\.{1,2}(?:/|$))[A-Za-z0-9._-]+';
const ALLOWED = [
  ['PATCH', `/v1/appStoreVersions/${ID}`],
  ['PATCH', `/v1/appStoreVersions/${ID}/relationships/build`],
  ['POST', '/v1/appStoreVersionLocalizations'],
  ['PATCH', `/v1/appStoreVersionLocalizations/${ID}`],
  ['POST', '/v1/appStoreReviewDetails'],
  ['PATCH', `/v1/appStoreReviewDetails/${ID}`],
  ['PATCH', `/v1/appInfos/${ID}`],
  ['POST', '/v1/appInfoLocalizations'],
  ['PATCH', `/v1/appInfoLocalizations/${ID}`],
  ['POST', '/v1/appScreenshotSets'],
  ['POST', '/v1/appScreenshots'],
  ['PATCH', `/v1/appScreenshots/${ID}`],
  ['DELETE', `/v1/appScreenshots/${ID}`],
].map(([method, path]) => [method, new RegExp(`^${path}$`, 'u')]);

export function assertAllowedWrite(method, path) {
  if (
    !ALLOWED.some(
      ([allowed, pattern]) => allowed === method && pattern.test(path)
    )
  )
    throw new Error(`Refusing App Store Connect write: ${method} ${path}`);
}

/**
 * Wraps the Apple client. Reads pass through; writes must be on the list and
 * are only recorded unless `apply` is set.
 */
export function guardedApple(apple, { apply, log = console.log }) {
  const writes = [];
  const client = async (path, options = {}) => {
    const method = options.method ?? 'GET';
    if (method === 'GET') return apple(path);
    assertAllowedWrite(method, path);
    writes.push(`${method} ${path}`);
    log(`${apply ? 'Write' : 'Would write'}: ${method} ${path}`);
    if (!apply) return { data: { id: 'dry-run', attributes: {} } };
    return apple(path, options);
  };
  client.writes = writes;
  return client;
}

export const resource = (type, { id, attributes, relationships } = {}) => ({
  data: {
    type,
    ...(id ? { id } : {}),
    ...(attributes ? { attributes } : {}),
    ...(relationships ? { relationships } : {}),
  },
});

export const toOne = (type, id) => ({ data: { type, id } });
