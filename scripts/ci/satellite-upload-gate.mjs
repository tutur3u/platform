import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { SERVING_WORKERS } from './serving-workers-apps.mjs';
import { cfCallCap, PUBLISHER_CALL_MS } from './serving-workers-deadline.mjs';
import { runGroup } from './serving-workers-process.mjs';
const provider = 'https://api.cloudflare.com';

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
  assert.match(account, /^[a-f0-9]{32}$/u);
  assert.ok(
    /^tuturuuu-(chat|cms|pay|forms|inventory|calendar|mail|apps|finance|drive|tasks)$/u.test(
      worker
    ) ||
      Object.values(SERVING_WORKERS).some((config) => config.worker === worker)
  );
  assert.ok(token);
  const proxyToken = randomUUID();
  const accountPath = `/client/v4/accounts/${account}`;
  const script = `${accountPath}/workers/scripts/${worker}`;
  // The pinned cf versions-get command uses the Workers SDK resource path.
  const versionParents = [
    `${script}/versions/`,
    `${accountPath}/workers/workers/${worker}/versions/`,
  ];
  const assets = `${accountPath}/workers/assets/upload`;
  let assetsWritten = 0;
  let totalUploadBytes = 0;
  let assetAuthorization;
  let versionAttempted = false;
  const server = createServer(async (request, response) => {
    const refuse = () => {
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
      const url = new URL(request.url, provider);
      if (url.origin !== provider) return refuse();
      const { pathname } = url;
      const method = request.method;
      const accountAuth =
        request.headers.authorization === `Bearer ${proxyToken}`;
      const versionPost =
        method === 'POST' && pathname === `${script}/versions`;
      const assetSession =
        method === 'POST' && pathname === `${script}/assets-upload-session`;
      const assetPost =
        method === 'POST' &&
        (pathname === assets ||
          (pathname.startsWith(assets + '/') &&
            /^[a-f0-9]{32,64}$/u.test(pathname.slice(assets.length + 1))));
      const read =
        method === 'GET' &&
        (pathname === script ||
          pathname === `${accountPath}/workers/services/${worker}` ||
          [
            '/versions',
            '/deployments',
            '/settings',
            '/script-settings',
            '/secrets',
          ].some((suffix) => pathname === script + suffix) ||
          versionParents.some(
            (parent) =>
              pathname.startsWith(parent) &&
              /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(
                pathname.slice(parent.length)
              )
          ));
      if (
        (!accountAuth &&
          !(
            assetPost &&
            assetAuthorization &&
            request.headers.authorization === assetAuthorization
          )) ||
        (!read && !versionPost && !assetSession && !assetPost)
      )
        return refuse();
      const headers = new Headers();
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
        if (versionPost) {
          if (versionAttempted) return refuse();
          versionAttempted = true;
          await reserve('upload');
        } else {
          if (versionAttempted || ++assetsWritten > 32) return refuse();
          await reserve('assets');
        }
        await verifyDeployment();
        await revalidate();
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
        const jwt = JSON.parse(payload.toString('utf8')).result?.jwt;
        if (typeof jwt !== 'string' || !jwt) return refuse();
        assetAuthorization = `Bearer ${jwt}`;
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
