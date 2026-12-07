import { closeSync, openSync, writeFileSync } from 'node:fs';
import { assertProductionGitRef } from './web-vinext-hosted-pin.mjs';

const worker = process.env.VINEXT_UPLOAD_WORKER;
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const ledger = process.env.VINEXT_UPLOAD_LEDGER;
const sha = process.env.VINEXT_PRODUCTION_SHA;
if (
  !/^tuturuuu-web-vinext-(api-core|api-ops|public-auth|dashboard|dashboard-apps|web-rest)$/u.test(
    worker ?? ''
  ) ||
  !/^[a-f0-9]{32}$/u.test(account ?? '') ||
  !ledger
) {
  throw new Error('Missing scoped upload identity');
}

const accountPath = `/client/v4/accounts/${account}`;
const scriptPath = `${accountPath}/workers/scripts/${worker}`;
let assetSessionStarted = false;

function guard(options) {
  const url = new URL(options.path, options.origin);
  const method = (options.method ?? 'GET').toUpperCase();
  if (url.origin !== 'https://api.cloudflare.com') {
    throw new Error('Unexpected Wrangler request origin');
  }
  if (method === 'GET' || method === 'HEAD') return;
  if (
    method === 'POST' &&
    url.pathname === `${scriptPath}/versions` &&
    url.searchParams.get('bindings_inherit') === 'strict'
  ) {
    assertProductionGitRef(sha, undefined, process.env.VINEXT_PIN_BRANCH);
    try {
      const fd = openSync(ledger, 'wx', 0o600);
      try {
        writeFileSync(fd, 'strict version-only upload\n');
      } finally {
        closeSync(fd);
      }
    } catch (error) {
      if (error?.code === 'EEXIST') {
        try {
          writeFileSync(
            `${ledger}.retry-blocked`,
            'blocked duplicate version upload\n',
            { flag: 'wx', mode: 0o600 }
          );
        } catch {
          // Already recorded or unwritable; still fail closed.
        }
        throw new Error('Duplicate version upload blocked');
      }
      throw error;
    }
    return;
  }
  if (
    method === 'POST' &&
    url.pathname === `${scriptPath}/assets-upload-session` &&
    !assetSessionStarted
  ) {
    assertProductionGitRef(sha, undefined, process.env.VINEXT_PIN_BRANCH);
    assetSessionStarted = true;
    return;
  }
  if (
    method === 'POST' &&
    url.pathname === `${accountPath}/workers/assets/upload` &&
    assetSessionStarted
  ) {
    assertProductionGitRef(sha, undefined, process.env.VINEXT_PIN_BRANCH);
    return;
  }
  throw new Error('Unexpected Wrangler write');
}

// Wrangler uses Undici. The separate child receives no GitHub token.
new Request('https://api.cloudflare.com');
for (const version of ['1', '2']) {
  const key = Symbol.for(`undici.globalDispatcher.${version}`);
  const dispatcher = globalThis[key];
  if (!dispatcher || typeof dispatcher.dispatch !== 'function') {
    throw new Error('Unable to install Wrangler transport guard');
  }
  globalThis[key] = new Proxy(dispatcher, {
    get(target, property) {
      if (property === 'dispatch') {
        return (options, handler) => {
          guard(options);
          return target.dispatch(options, handler);
        };
      }
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
