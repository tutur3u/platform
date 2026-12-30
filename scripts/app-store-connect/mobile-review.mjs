import { createPrivateKey, sign } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const bundle = 'com.tuturuuu.app.mobile';
const version = '0.27.63';
const states = new Set([
  'ACCEPTED',
  'DEVELOPER_REJECTED',
  'DEVELOPER_REMOVED_FROM_SALE',
  'IN_REVIEW',
  'INVALID_BINARY',
  'METADATA_REJECTED',
  'PENDING_APPLE_RELEASE',
  'PENDING_CONTRACT',
  'PENDING_DEVELOPER_RELEASE',
  'PREPARE_FOR_SUBMISSION',
  'PROCESSING_FOR_DISTRIBUTION',
  'PROCESSING_FOR_APP_STORE',
  'READY_FOR_DISTRIBUTION',
  'READY_FOR_SALE',
  'READY_FOR_REVIEW',
  'REJECTED',
  'REMOVED_FROM_SALE',
  'WAITING_FOR_EXPORT_COMPLIANCE',
  'WAITING_FOR_REVIEW',
]);

export async function readMobileReview(authenticatedFetch) {
  async function one(path, filters, type) {
    const url = new URL(path, 'https://api.appstoreconnect.apple.com');
    url.search = new URLSearchParams({ ...filters, limit: '2' }).toString();
    const response = await authenticatedFetch(url.href, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    if (response.status !== 200 || response.redirected) throw new Error();
    const { data, links, meta } = await response.json();
    if (
      !Array.isArray(data) ||
      data.length !== 1 ||
      data[0]?.type !== type ||
      typeof data[0].id !== 'string' ||
      !data[0].id ||
      links?.next != null ||
      (meta?.paging && meta.paging.total !== 1)
    ) {
      throw new Error();
    }
    return data[0];
  }

  try {
    const app = await one(
      '/v1/apps',
      { 'filter[bundleId]': bundle, 'fields[apps]': 'bundleId' },
      'apps'
    );
    if (app.attributes.bundleId !== bundle || !/^[0-9]+$/.test(app.id)) {
      throw new Error();
    }
    const { attributes } = await one(
      `/v1/apps/${app.id}/appStoreVersions`,
      {
        'filter[platform]': 'IOS',
        'filter[versionString]': version,
        'fields[appStoreVersions]':
          'platform,versionString,appVersionState,appStoreState,releaseType',
      },
      'appStoreVersions'
    );
    const {
      platform,
      versionString,
      appVersionState,
      appStoreState,
      releaseType,
    } = attributes;
    const state = appVersionState ?? appStoreState;
    if (
      platform !== 'IOS' ||
      versionString !== version ||
      !states.has(state) ||
      !['MANUAL', 'AFTER_APPROVAL', 'SCHEDULED'].includes(releaseType)
    ) {
      throw new Error();
    }
    return { version, state, releaseType };
  } catch {
    throw new Error('Mobile review unavailable');
  }
}

function encode(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

export async function runReview(env, request, log) {
  try {
    const kid = env.EASY_ASC_KEY_ID;
    const iss = env.EASY_ASC_ISSUER_ID;
    if (
      !/^[A-Z0-9]{10}$/u.test(kid ?? '') ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(iss ?? '')
    ) {
      throw new Error();
    }
    const key = createPrivateKey(env.EASY_ASC_PRIVATE_KEY);
    if (key.asymmetricKeyDetails?.namedCurve !== 'prime256v1')
      throw new Error();

    const result = await readMobileReview((url, options) => {
      const now = Math.floor(Date.now() / 1000);
      const header = encode({ alg: 'ES256', kid, typ: 'JWT' });
      const claims = encode({
        iss,
        iat: now - 10,
        exp: now + 120,
        aud: 'appstoreconnect-v1',
        scope: [`GET ${new URL(url).pathname}`],
      });
      const data = `${header}.${claims}`;
      const signature = sign('sha256', Buffer.from(data), {
        key,
        dsaEncoding: 'ieee-p1363',
      }).toString('base64url');
      return request(url, {
        ...options,
        headers: { Authorization: `Bearer ${data}.${signature}` },
      });
    });
    log(
      `iOS ${result.version} · ${result.state} · releaseType ${result.releaseType}`
    );
    return 0;
  } catch {
    log('Mobile review unavailable');
    return 1;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  process.exitCode = await runReview(process.env, fetch, console.log);
}
