import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { SERVING_WORKERS } from './serving-workers-apps.mjs';
import { cfCallCap, PUBLISHER_CALL_MS } from './serving-workers-deadline.mjs';
import { runGroup } from './serving-workers-process.mjs';
import { wave1CfPackagePath } from './wave1-cf-output.mjs';
const provider = 'https://api.cloudflare.com';

/**
 * The exact User-Agent of the pinned cf CLI every gated publisher runs
 * (Calendar's installation, see void-cf-publisher.mjs cfCommand). Cloudflare
 * attributes writes by client: forwarding cf's own UA keeps a gated upload
 * from being recorded as a script-API write (`last_deployed_from: "api"`),
 * which cf's strict `versions upload` refuses to overwrite.
 */
export function expectedCfUserAgent(packagePath = wave1CfPackagePath) {
  const { name, version } = JSON.parse(readFileSync(packagePath(), 'utf8'));
  assert.equal(name, 'cf', 'Pinned cf package expected');
  assert.ok(
    typeof version === 'string' && version.length > 0,
    'Pinned cf package has no version'
  );
  return `cf-cli/${version}`;
}
const ACCOUNT_PATTERN = /^[a-f0-9]{32}$/u;
const SATELLITE_WORKER_PATTERN =
  /^tuturuuu-(chat|cms|pay|forms|inventory|calendar|mail|apps|finance|drive|tasks|rewise|shortener|storefront|marketing|workspace)$/u;
const ASSET_BUCKET_PATTERN = /^[a-f0-9]{32,64}$/u;
const VERSION_UUID_PATTERN = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
function hasUnsafeTargetChar(value) {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    const ch = value[i];
    if (
      code <= 0x1f ||
      code === 0x7f ||
      ch === '#' ||
      ch === '\\' ||
      ch === '@' ||
      ch === '%'
    ) {
      return true;
    }
  }
  return false;
}
const READ_SUFFIXES = [
  '/versions',
  '/deployments',
  '/settings',
  '/script-settings',
  '/secrets',
];
const ALLOWED_QUERY_PARAMS = {
  read: {
    page: /^[1-9][0-9]{0,3}$/u,
    per_page: /^[1-9][0-9]{0,3}$/u,
    deployable: /^(?:true|false)$/u,
  },
  versionPost: {
    bindings_inherit: /^strict$/u,
  },
  assetSession: {},
  assetPost: {
    base64: /^true$/u,
  },
};

function isAllowedWorker(worker) {
  return (
    typeof worker === 'string' &&
    (SATELLITE_WORKER_PATTERN.test(worker) ||
      Object.values(SERVING_WORKERS).some((config) => config.worker === worker))
  );
}

/**
 * Resolve an incoming loopback proxy target strictly onto an allowlisted
 * Cloudflare Workers API path and query set on `https://api.cloudflare.com`.
 * Reconstructs the upstream URL from validated constants and captures so no
 * untrusted authority, traversal segment, fragment, or arbitrary query passes.
 */
export function resolveSatelliteUpstreamUrl(
  requestTarget,
  method,
  { account, worker }
) {
  if (
    typeof requestTarget !== 'string' ||
    typeof method !== 'string' ||
    !ACCOUNT_PATTERN.test(account ?? '') ||
    !isAllowedWorker(worker)
  ) {
    return null;
  }
  if (
    !requestTarget.startsWith('/') ||
    requestTarget.startsWith('//') ||
    hasUnsafeTargetChar(requestTarget)
  ) {
    return null;
  }
  const queryIndex = requestTarget.indexOf('?');
  const rawPath =
    queryIndex === -1 ? requestTarget : requestTarget.slice(0, queryIndex);
  const rawQuery = queryIndex === -1 ? '' : requestTarget.slice(queryIndex + 1);
  if (
    rawPath.split('/').some((segment) => segment === '.' || segment === '..')
  ) {
    return null;
  }

  const accountPath = `/client/v4/accounts/${account}`;
  const script = `${accountPath}/workers/scripts/${worker}`;
  const service = `${accountPath}/workers/services/${worker}`;
  const workerObject = `${accountPath}/workers/workers/${worker}`;
  const versionParents = [`${script}/versions/`, `${workerObject}/versions/`];
  const assets = `${accountPath}/workers/assets/upload`;

  let kind = null;
  let canonicalPath = null;
  if (method === 'POST') {
    if (rawPath === `${script}/versions`) {
      kind = 'versionPost';
      canonicalPath = `${script}/versions`;
    } else if (rawPath === `${script}/assets-upload-session`) {
      kind = 'assetSession';
      canonicalPath = `${script}/assets-upload-session`;
    } else if (rawPath === assets) {
      kind = 'assetPost';
      canonicalPath = assets;
    } else if (rawPath.startsWith(`${assets}/`)) {
      const bucket = ASSET_BUCKET_PATTERN.exec(
        rawPath.slice(assets.length + 1)
      )?.[0];
      if (bucket) {
        kind = 'assetPost';
        canonicalPath = `${assets}/${bucket}`;
      }
    }
  } else if (method === 'GET') {
    if (rawPath === script) {
      kind = 'read';
      canonicalPath = script;
    } else if (rawPath === `${workerObject}/versions`) {
      // GA's version-list alias reaches the existing Worker-scoped read endpoint.
      kind = 'read';
      canonicalPath = `${script}/versions`;
    } else if (rawPath === workerObject) {
      // After a version POST that reports has_preview, cf reads this Worker's
      // preview subdomain here; no script-scoped endpoint has that shape.
      kind = 'read';
      canonicalPath = workerObject;
    } else if (rawPath === service) {
      kind = 'read';
      canonicalPath = service;
    } else {
      const matchedSuffix = READ_SUFFIXES.find(
        (suffix) => rawPath === script + suffix
      );
      if (matchedSuffix) {
        kind = 'read';
        canonicalPath = script + matchedSuffix;
      } else {
        for (const parent of versionParents) {
          if (!rawPath.startsWith(parent)) continue;
          const versionId = VERSION_UUID_PATTERN.exec(
            rawPath.slice(parent.length)
          )?.[0];
          if (versionId) {
            kind = 'read';
            canonicalPath = `${parent}${versionId}`;
            break;
          }
        }
      }
    }
  }
  if (!kind || !canonicalPath) return null;

  const safeParams = new URLSearchParams();
  if (rawQuery.length > 0) {
    const allowed = ALLOWED_QUERY_PARAMS[kind];
    const seen = new Set();
    for (const pair of rawQuery.split('&')) {
      if (!pair) return null;
      const eq = pair.indexOf('=');
      if (eq <= 0) return null;
      const key = pair.slice(0, eq);
      const value = pair.slice(eq + 1);
      if (seen.has(key) || !Object.hasOwn(allowed, key)) return null;
      if (!allowed[key].test(value)) return null;
      seen.add(key);
      safeParams.set(key, value);
    }
  }

  const url = new URL(provider);
  url.pathname = canonicalPath;
  if (safeParams.size > 0) url.search = safeParams.toString();
  if (url.origin !== provider) return null;
  return { kind, url };
}

// Asset uploads are sized from the provider's own session answer, the way
// cf 1.0.0's uploader reads it: bulk mode makes one POST per bucket to
// `assets/upload?base64=true`; per-file mode (session JWT claim
// `wrangler_single_asset_uploads`) makes one POST per hash to
// `assets/upload/<hash>`. Each upload may be retried 5 times, plus 5 more on
// gateway errors.
const ASSET_ATTEMPTS = 11;
const MAX_MANIFEST_ENTRIES = 20_000;
const ASSET_HASH = /^[a-f0-9]{32,64}$/u;
// Asset blobs are content-addressed and unreferenced until the version POST,
// which is always fully fenced; asset POSTs reuse a fence younger than this.
const ASSET_FENCE_REUSE_MS = 10_000;

function singleAssetUploads(jwt) {
  try {
    const claims = JSON.parse(
      Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8')
    );
    return claims?.wrangler_single_asset_uploads === true;
  } catch {
    return false;
  }
}

/**
 * The asset upload plan from one session exchange: the hashes the provider
 * asked for (each one requested in the session manifest), the upload mode,
 * and the POST budget. Throws on anything malformed.
 */
export function assetUploadPlan(requestBody, responseBody) {
  const manifest = JSON.parse(requestBody.toString('utf8'))?.manifest;
  assert.ok(
    manifest !== null &&
      typeof manifest === 'object' &&
      !Array.isArray(manifest)
  );
  const entries = Object.values(manifest);
  assert.ok(entries.length > 0 && entries.length <= MAX_MANIFEST_ENTRIES);
  const requested = new Set();
  for (const entry of entries) {
    assert.match(entry?.hash ?? '', ASSET_HASH);
    requested.add(entry.hash);
  }
  const result = JSON.parse(responseBody.toString('utf8'))?.result;
  assert.ok(typeof result?.jwt === 'string' && result.jwt.length > 0);
  const buckets = result.buckets ?? [];
  assert.ok(Array.isArray(buckets));
  const hashes = new Set();
  for (const bucket of buckets) {
    assert.ok(Array.isArray(bucket) && bucket.length > 0);
    for (const hash of bucket) {
      assert.ok(requested.has(hash));
      hashes.add(hash);
    }
  }
  const perFile = singleAssetUploads(result.jwt);
  return {
    jwt: result.jwt,
    perFile,
    hashes,
    budget: (perFile ? hashes.size : buckets.length) * ASSET_ATTEMPTS,
  };
}

export async function gatedSatelliteUpload({
  account,
  worker,
  token,
  execute,
  reserve,
  verifyDeployment,
  revalidate,
  cloudflare = fetch,
}) {
  assert.match(account, ACCOUNT_PATTERN);
  assert.ok(isAllowedWorker(worker));
  assert.ok(token);
  const userAgent = expectedCfUserAgent();
  const proxyToken = randomUUID();
  let assetPlan;
  let assetPosts = 0;
  const attemptsByHash = new Map();
  let lastFence = 0;
  const assetsPath = `/client/v4/accounts/${account}/workers/assets/upload`;
  let totalUploadBytes = 0;
  let versionAttempted = false;
  const server = createServer(async (request, response) => {
    const refuse = () => {
      // Method and path only: no query values, headers or bodies.
      console.error(
        `Satellite upload gate refused ${String(request.method).slice(0, 16)} ${String(request.url).split('?')[0].slice(0, 300)}`
      );
      if (response.headersSent) return response.destroy();
      response.writeHead(409, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          success: false,
          errors: [
            { code: 1, message: 'Satellite upload gate refused the request' },
          ],
        })
      );
    };
    try {
      // Only the pinned cf CLI may speak through the gate, and only as itself:
      // anything else is refused before a fence, reservation or provider call.
      if (request.headers['user-agent'] !== userAgent) return refuse();
      const method = request.method;
      const resolved = resolveSatelliteUpstreamUrl(request.url, method, {
        account,
        worker,
      });
      if (!resolved) return refuse();
      const { kind, url } = resolved;
      const read = kind === 'read';
      const versionPost = kind === 'versionPost';
      const assetSession = kind === 'assetSession';
      const assetPost = kind === 'assetPost';
      const accountAuth =
        request.headers.authorization === `Bearer ${proxyToken}`;
      // Asset POSTs speak only with the session JWT; everything else only
      // with the gate's own proxy token.
      if (
        assetPost
          ? !assetPlan ||
            request.headers.authorization !== `Bearer ${assetPlan.jwt}`
          : !accountAuth
      )
        return refuse();
      const headers = new Headers({ 'user-agent': userAgent });
      for (const name of ['accept', 'content-type'])
        if (request.headers[name]) headers.set(name, request.headers[name]);
      if (accountAuth) headers.set('authorization', `Bearer ${token}`);
      else if (request.headers.authorization)
        headers.set('authorization', request.headers.authorization);
      let body;
      if (!read) {
        const chunks = [];
        let bytes = 0;
        for await (const chunk of request) {
          bytes += chunk.length;
          totalUploadBytes += chunk.length;
          if (bytes > 128 * 1024 * 1024 || totalUploadBytes > 512 * 1024 * 1024)
            return refuse();
          chunks.push(chunk);
        }
        body = Buffer.concat(chunks);
        if (versionAttempted) return refuse();
        if (versionPost) {
          versionAttempted = true;
          await reserve('upload');
        } else if (assetSession) {
          // One session per run: a second plan could double the budget.
          if (assetPlan) return refuse();
          await reserve('assets');
        } else {
          if (++assetPosts > assetPlan.budget) return refuse();
          const tail = url.pathname.slice(assetsPath.length);
          if (assetPlan.perFile) {
            const hash = tail.slice(1);
            const attempts = (attemptsByHash.get(hash) ?? 0) + 1;
            if (
              url.search !== '' ||
              !tail.startsWith('/') ||
              !assetPlan.hashes.has(hash) ||
              attempts > ASSET_ATTEMPTS
            )
              return refuse();
            attemptsByHash.set(hash, attempts);
          } else if (tail !== '' || url.search !== '?base64=true') {
            return refuse();
          }
        }
        if (!assetPost || Date.now() - lastFence >= ASSET_FENCE_REUSE_MS) {
          if (assetPost) await reserve('assets');
          await verifyDeployment();
          await revalidate();
          lastFence = Date.now();
        }
      }
      const result = await cloudflare(url, {
        method,
        headers,
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(90_000),
      });
      const payload = Buffer.from(await result.arrayBuffer());
      if (assetSession && result.ok) {
        try {
          assetPlan = assetUploadPlan(body, payload);
        } catch {
          return refuse();
        }
      }
      response.writeHead(result.status, {
        'content-type':
          result.headers.get('content-type') ?? 'application/json',
      });
      response.end(payload);
    } catch {
      refuse();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    return await execute(
      `http://127.0.0.1:${server.address().port}/client/v4`,
      proxyToken
    );
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

/**
 * Run a cf publisher behind the upload gate in its own process group
 * (serving-workers-process.mjs): a timeout kills every cf process it
 * started before the gate closes, and each cf call it makes is capped
 * below `timeout` (VOID_CF_CALL_TIMEOUT_MS).
 */
export async function executeGatedPublisher(
  command,
  args,
  env,
  gate,
  { cwd, input, timeout = PUBLISHER_CALL_MS } = {}
) {
  return gatedSatelliteUpload({
    ...gate,
    execute: (base, token) =>
      runGroup(command, args, {
        env: {
          PATH: env.PATH,
          TMPDIR: env.TMPDIR,
          CLOUDFLARE_ACCOUNT_ID: gate.account,
          CF_SEND_TELEMETRY: 'false',
          CF_API_BASE_URL: base,
          CLOUDFLARE_API_BASE_URL: base,
          CLOUDFLARE_API_TOKEN: token,
          VOID_CF_CALL_TIMEOUT_MS: String(cfCallCap(timeout)),
        },
        cwd,
        timeout,
        input: input ?? '',
        captureStderr: true,
        log: false,
      }),
  });
}
