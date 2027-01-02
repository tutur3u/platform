import { githubIdentity } from './github-identity.mjs';

import { decodePublication } from '../lumen-packs/publication-state.mjs';

const APP = 'com.tuturuuu.desktop.nightly';
const VERSION = /^1\.1\.\d{6}(?!00)\d{2}$/u;
const SHA = /^[a-f0-9]{40}$/u;
const DIGEST = /^[a-f0-9]{64}$/u;
const ETAG = /^"[a-f0-9]{32}(?:-\d+)?"$/u;
const MAX_APP = 300_000_000;
const MAX_RECORD = 128_000;
const ZIP = 'Tuturuuu-Nightly-macos-arm64.zip';
const DMG = 'Tuturuuu-Nightly-macos-arm64.dmg';
const CURRENT = 'current/publication.json';
const LEGACY = new Set(['current/latest.json', 'current/releases.json']);

function approved(record, identity, version, now, repositoryId, action) {
  return (
    record?.enabled === true &&
    (action === 'withdraw' || record.stop === false) &&
    record.action === action &&
    record.repositoryId === repositoryId &&
    identity.repositoryId === repositoryId &&
    record.run === identity.run &&
    record.workflowCommit === identity.workflowCommit &&
    record.version === version &&
    SHA.test(record.source ?? '') &&
    Number.isSafeInteger(record.validFrom) &&
    Number.isSafeInteger(record.until) &&
    now < identity.expires &&
    record.validFrom <= now &&
    now < record.until &&
    record.until - record.validFrom <= 86_400_000 &&
    /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/u.test(record.decisionId ?? '')
  );
}

function specification(record, key) {
  const names = {
    [`fixed/${record.version}/${ZIP}`]: ['zip', 'application/zip', MAX_APP],
    [`fixed/${record.version}/${DMG}`]: [
      'dmg',
      'application/x-apple-diskimage',
      MAX_APP,
    ],
    [`publication-receipts/${record.version}.json`]: [
      'receipt',
      'application/json',
      MAX_RECORD,
    ],
    [CURRENT]: ['snapshot', 'application/json', MAX_RECORD],
  };
  const definition = names[key];
  if (!definition) return null;
  const [name, type, max] = definition;
  const file = record.files?.[name];
  if (
    !DIGEST.test(file?.sha256 ?? '') ||
    !Number.isSafeInteger(file.size) ||
    file.size <= 0 ||
    file.size > max
  )
    throw new Error('Invalid publication digest or size');
  return { ...file, type };
}

async function readSmall(stream, length) {
  const bytes = new Uint8Array(length);
  let offset = 0;
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.length > length) throw new Error('Record too large');
      bytes.set(value, offset);
      offset += value.length;
    }
  } finally {
    await reader.cancel();
  }
  if (offset !== length) throw new Error('Incomplete record');
  return bytes;
}

async function digest(bytes) {
  const value = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(value, (byte) => byte.toString(16).padStart(2, '0')).join(
    ''
  );
}

function validWithdrawal(original, proposed, version) {
  const expected = structuredClone(original);
  const entry = expected.history.releases.find(
    (item) => item.version === version
  );
  if (!entry) {
    if (!expected.blocked?.includes(version))
      expected.blocked = [...(expected.blocked ?? []), version];
    return JSON.stringify(expected) === JSON.stringify(proposed);
  }
  entry.withdrawn = true;
  if (expected.latest?.version === version) {
    expected.pendingReceipt = {
      latest: expected.latest,
      receipt: expected.receipt,
    };
    expected.latest = null;
    expected.feed = null;
    delete expected.receipt;
  }
  return JSON.stringify(expected) === JSON.stringify(proposed);
}

function advancesOffer(original, proposed, version) {
  const existing = original?.history.releases ?? [];
  const [entry, ...tail] = proposed.history.releases;
  return (
    entry?.version === version &&
    entry.withdrawn !== true &&
    !original?.blocked?.includes(version) &&
    (!existing[0] || entry.build > existing[0].build) &&
    JSON.stringify(original?.blocked ?? []) ===
      JSON.stringify(proposed.blocked ?? []) &&
    original?.history.complete === proposed.history.complete &&
    JSON.stringify(existing.slice(0, 49)) === JSON.stringify(tail)
  );
}

async function filesReady(bucket, record, state, version) {
  if (
    state.latest?.version !== version ||
    state.latest.commit !== record.source ||
    state.history.releases[0]?.version !== version
  )
    return false;
  for (const [name, kind, key] of [
    [ZIP, 'zip', 'zip'],
    [DMG, 'image', 'dmg'],
  ]) {
    const published = state.latest.files?.[kind];
    const expected = record.files?.[key];
    if (
      !expected ||
      published?.sha256 !== expected.sha256 ||
      published.size !== expected.size ||
      published.name !== name
    )
      return false;
    const object = await bucket.head(`fixed/${version}/${name}`);
    if (
      !object ||
      object.size !== expected.size ||
      object.customMetadata?.sha256 !== expected.sha256
    )
      return false;
  }
  return true;
}

/** The authority is a private binding. Its results are freshly read for writes. */
export function gateway({
  identify = githubIdentity,
  authority,
  bucket,
  repositoryId,
  now = Date.now,
  log = console.info,
}) {
  return {
    async fetch(request) {
      const url = new URL(request.url);
      const path = url.pathname.slice(1);
      const version = request.headers.get('X-Nightly-Version');
      const method = request.method;
      let run;
      let operation = 'unclassified';
      let decision;
      const answer = (status, result, init = {}) => {
        log(
          JSON.stringify({
            event: 'nightly-publication',
            run,
            version: VERSION.test(version ?? '') ? version : undefined,
            method: ['GET', 'PUT'].includes(method) ? method : 'other',
            operation,
            decision,
            status,
            result,
          })
        );
        return new Response(init.body ?? null, {
          status,
          headers: { 'Cache-Control': 'no-store', ...init.headers },
        });
      };
      if (!['GET', 'PUT'].includes(method)) return answer(405, 'method');
      if (
        url.protocol !== 'https:' ||
        url.search ||
        url.hash ||
        !VERSION.test(version ?? '')
      )
        return answer(403, 'route');
      const action = request.headers.get('X-Nightly-Action') ?? 'publish';
      if (!['publish', 'withdraw'].includes(action))
        return answer(403, 'action');
      operation =
        path === CURRENT
          ? 'snapshot'
          : LEGACY.has(path)
            ? 'legacy-read'
            : path === `fixed/${version}/${ZIP}`
              ? 'zip'
              : path === `fixed/${version}/${DMG}`
                ? 'dmg'
                : /^publication-receipts\/1\.1\.\d{8}\.json$/u.test(path) &&
                    (method === 'GET' ||
                      path === `publication-receipts/${version}.json`)
                  ? 'receipt'
                  : 'unknown';
      if (
        operation === 'unknown' ||
        (method === 'PUT' && operation === 'legacy-read') ||
        (action === 'withdraw' && operation !== 'snapshot')
      )
        return answer(403, 'route');
      let identity;
      try {
        identity = await identify(request.headers.get('Authorization'));
        run = identity.run;
      } catch {
        return answer(401, 'identity');
      }
      try {
        const context = { identity, version, action, method, operation, path };
        const record = await authority(context);
        if (!approved(record, identity, version, now(), repositoryId, action))
          return answer(403, 'decision');
        decision = record.decisionId;
        if (method === 'GET') {
          const object = await bucket.get(path);
          return object
            ? answer(200, 'read', {
                body: object.body,
                headers: { ETag: object.httpEtag },
              })
            : answer(404, 'absent');
        }

        const spec = specification(record, path);
        const ifMatch = request.headers.get('If-Match');
        const ifNoneMatch = request.headers.get('If-None-Match');
        const create = !ifMatch && ifNoneMatch === '*';
        const replace =
          path === CURRENT &&
          ifNoneMatch === null &&
          ETAG.test(ifMatch ?? '') &&
          ifMatch === record.previousETag;
        if (
          !(create || replace) ||
          (path === CURRENT && create && record.previousETag !== null)
        )
          return answer(412, 'condition');
        if (
          !request.body ||
          request.headers.get('Content-Length') !== String(spec.size) ||
          request.headers.get('Content-Type') !== spec.type
        )
          return answer(400, 'body-metadata');

        let bytes = request.body;
        let sha256 = spec.sha256;
        if (operation === 'snapshot' || operation === 'receipt') {
          bytes = await readSmall(request.body, spec.size);
          if ((await digest(bytes)) !== sha256)
            return answer(400, 'body-checksum');
        }
        if (operation === 'snapshot') {
          const proposed = decodePublication(
            new TextDecoder().decode(bytes),
            APP
          );
          const originalObject = await bucket.get(CURRENT);
          const original =
            originalObject &&
            decodePublication(await originalObject.text(), APP);
          if (action === 'withdraw') {
            if (
              !original &&
              ((await bucket.head('current/latest.json')) ||
                (await bucket.head('current/releases.json')))
            )
              return answer(409, 'legacy-pointers');
            const baseline = original ?? {
              schema: 1,
              latest: null,
              feed: null,
              history: { schema: 1, app: APP, releases: [] },
            };
            if (!validWithdrawal(baseline, proposed, version))
              return answer(403, 'withdrawal');
          } else if (
            !advancesOffer(original, proposed, version) ||
            !(await filesReady(bucket, record, proposed, version))
          ) {
            return answer(409, 'files');
          }
        }
        const fresh = await authority({ ...context, sha256 });
        if (
          !approved(fresh, identity, version, now(), repositoryId, action) ||
          JSON.stringify(fresh) !== JSON.stringify(record)
        )
          return answer(403, 'decision-changed');
        let publicationTime;
        if (operation === 'snapshot' && action === 'publish') {
          const state = JSON.parse(new TextDecoder().decode(bytes));
          const published = new Date(now()).toISOString();
          publicationTime = published;
          state.latest.published = published;
          state.feed.releases[0].updateTo.pub_date = published;
          state.history.releases[0].published = published;
          bytes = new TextEncoder().encode(JSON.stringify(state));
          sha256 = undefined;
        }
        const written = await bucket.put(path, bytes, {
          onlyIf: new Headers(
            create ? { 'If-None-Match': '*' } : { 'If-Match': ifMatch }
          ),
          ...(sha256 && { sha256 }),
          httpMetadata: { contentType: spec.type },
          ...(sha256 && { customMetadata: { sha256 } }),
        });
        return written
          ? answer(200, 'written', {
              headers: {
                ETag: written.httpEtag,
                ...(publicationTime && {
                  'X-Nightly-Published': publicationTime,
                }),
              },
            })
          : answer(412, 'condition');
      } catch {
        return answer(503, 'dependency-or-write');
      }
    },
  };
}

export default {
  fetch(request, env) {
    return gateway({
      repositoryId: env.NIGHTLY_REPOSITORY_ID,
      bucket: env.NIGHTLY,
      async authority(context) {
        const response = await env.NIGHTLY_PUBLICATION_AUTHORITY.fetch(
          'https://nightly-publication-authority.invalid/decision',
          { method: 'POST', body: JSON.stringify(context) }
        );
        if (!response.ok) throw new Error('Publication authority unavailable');
        return response.json();
      },
    }).fetch(request);
  },
};
