// Moves one signed snapshot between main and the cache Worker. Pull requests
// read GitHub's copy instead. Main jobs identify themselves with GitHub's short-lived token for the job, so there is no cache
// credential to keep. Nothing here is trusted: readers verify the signature.
const maxBytes = 96 * 1024 * 1024;
const host = 'https://cache.tuturuuu.com';

async function readBounded(response, limit) {
  const chunks = [];
  let bytes = 0;
  for await (const part of response.body) {
    bytes += part.byteLength;
    if (bytes > limit) throw new Error('Snapshot response too large');
    chunks.push(part);
  }
  return Buffer.concat(chunks, bytes);
}

async function identityToken(env, audience, send = fetch) {
  const url = new URL(env.ACTIONS_ID_TOKEN_REQUEST_URL);
  // The request token may only go to GitHub.
  if (
    url.protocol !== 'https:' ||
    !url.hostname.endsWith('.actions.githubusercontent.com') ||
    !env.ACTIONS_ID_TOKEN_REQUEST_TOKEN
  )
    throw new Error('No GitHub identity for this job');
  url.searchParams.set('audience', audience);
  const response = await send(url.href, {
    headers: { authorization: 'Bearer ' + env.ACTIONS_ID_TOKEN_REQUEST_TOKEN },
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error('No GitHub identity for this job');
  const { value } = JSON.parse(
    (await readBounded(response, 16384)).toString('utf8')
  );
  if (typeof value !== 'string' || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(value))
    throw new Error('No GitHub identity for this job');
  return value;
}

async function credentials(env, send) {
  return {
    authorization: 'Bearer ' + (await identityToken(env, host, send)),
    'CF-Access-Client-Id': env.SNAPSHOT_ACCESS_ID,
    'CF-Access-Client-Secret': env.SNAPSHOT_ACCESS_SECRET,
  };
}

async function request(env, method, body, tag, send) {
  return send(host + '/v1/snapshots/' + env.SNAPSHOT_FAMILY, {
    method,
    headers: {
      ...(await credentials(env, send)),
      ...(body && {
        'x-artifact-tag': tag,
        'content-type': 'application/octet-stream',
      }),
    },
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(45000),
  });
}

// 'older' means that a newer main run is already stored, which is no failure.
async function upload(env, body, tag, send = fetch) {
  if (body.length > maxBytes) return 'refused';
  const response = await request(env, 'PUT', body, tag, send);
  await response.body?.cancel();
  if (response.headers.get('x-turbo-cache-spend') === 'warning')
    console.log('::warning::The shared cache reached its cost warning level.');
  if (response.status === 201) return 'stored';
  return response.headers.get('x-turbo-cache-denied') === 'not-newer'
    ? 'older'
    : 'refused';
}

// Whether the Worker now refuses every read by our own machines.
async function stopReads(env, send = fetch) {
  const response = await send(host + '/v1/stops/' + env.SNAPSHOT_FAMILY, {
    method: 'PUT',
    headers: await credentials(env, send),
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
  });
  await response.body?.cancel();
  return response.status === 200;
}

// Returns the newest snapshot, or null when there is none.
async function newest(env, send = fetch) {
  const response = await request(env, 'GET', undefined, '', send);
  const length = Number(response.headers.get('content-length'));
  const run = Number(response.headers.get('x-snapshot-run'));
  if (
    response.status !== 200 ||
    !Number.isSafeInteger(length) ||
    length <= 0 ||
    length > maxBytes ||
    !Number.isSafeInteger(run) ||
    run <= 0 ||
    response.headers.get('content-type') !== 'application/octet-stream'
  ) {
    await response.body?.cancel();
    return null;
  }
  const data = await readBounded(response, length);
  if (data.length !== length) throw new Error('Invalid snapshot size');
  return { data, tag: response.headers.get('x-artifact-tag'), run };
}

module.exports = {
  identityToken,
  maxBytes,
  newest,
  readBounded,
  stopReads,
  upload,
};
