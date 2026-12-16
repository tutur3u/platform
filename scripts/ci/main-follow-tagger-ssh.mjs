// SSH deploy-key tag push, pinned GitHub host keys, fingerprint self-check,
// OIDC token fetch, and GitHub HTTP error classifiers for Job 2
// (release-tagger). Uses Node.js built-ins only.
// - Never passes private key bytes in argv or logs.
// - Writes key + pinned known_hosts into an isolated 0700 temp directory with
//   0600 file modes and wipes/deletes them in finally.
// - Enforces StrictHostKeyChecking=yes, IdentitiesOnly=yes, no force-push, and
//   exact refs/tags/release/<app>/<sha12> refspec bound to <sha>.
import assert from 'node:assert/strict';
import { execFileSync as nodeExecFileSync } from 'node:child_process';
import {
  closeSync,
  fsyncSync,
  mkdtempSync,
  openSync,
  rmSync,
  writeSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const GITHUB_API = 'https://api.github.com';
export const REPOSITORY = 'tutur3u/platform';
export const DEFAULT_SSH_REMOTE = 'git@github.com:tutur3u/platform.git';
export const DEFAULT_HTTPS_REMOTE = 'https://github.com/tutur3u/platform.git';
export const MAIN_FOLLOW_AUDIENCE = 'tuturuuu-main-follow';

// Deploy key provisioned in the main-only `release-tagger` environment
// (GitHub deploy key id 173431124, ruleset 29675811 bypass for release/**).
export const EXPECTED_DEPLOY_KEY_FINGERPRINT =
  'SHA256:0/OXHGxk1XhGvpSmqSPVfxqrulTj8ekUau4NjNq8H2k';

// Official GitHub SSH host keys from https://api.github.com/meta.
export const GITHUB_SSH_HOST_KEYS = Object.freeze([
  'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl',
  'github.com ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBEmKSENjQEezOmxkZMy7opKgwFB9nkt5YRrYMjNuG5N87uRgg6CLrbo5wAdT/y6v0mKV0U2w0WZ2YB/++Tpockg=',
  'github.com ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABgQCj7ndNxQowgcQnjshcLrqPEiiphnt+VTTvDP6mHBL9j1aNUkY4Ue1gvwnGLVlOhGeYrnZaMgRK6+PKCUXaDbC7qtbW8gIkhL7aGCsOr/C56SJMy/BCZfxd1nWzAOxSDPgVsmerOBYfNqltV9/hWCqBywINIR+5dIg6JTJ72pcEpEjcYgXkE2YEFXV1JHnsKgbLWNlhScqb2UmyRkQyytRLtL+38TGxkxCflmO+5Z8CSSNY7GidjMIZ7Q4zMjA2n1nGrlTDkzwDCsw+wqFPGQA179cnfGWOWRVruj16z6XyvxvjJwbz0wQZ75XK5tKSb7FNyeIEs4TT4jk+S4dhPeAUC5y+bDYirYgM4GC7uEnztnZyaVWQ7B381AK4Qdrwt51ZqExKbQpTUNn+EjqoTwvqNj4kqx5QUCI0ThS/YkOxJCXmPUWZbhjpCg56i+2aB6CmK2JGhn57K5mj0MNdBXA4/WnwH6XoPWJzK5Nyu2zB3nAZp+S5hpQs+p1vN1/wsjk=',
]);

const SHA = /^[0-9a-f]{40}$/u;
const RELEASE_TAG_RE =
  /^refs\/tags\/release\/([a-z0-9][a-z0-9-]{0,63})\/([a-f0-9]{12})$/u;
const SAFE_TEMP_PATH_RE = /^[A-Za-z0-9/_.-]+$/u;
const SHA256_FINGERPRINT_RE = /\b(SHA256:[A-Za-z0-9+/=]+)\b/u;

const SECONDARY_RATE_LIMIT_RE =
  /secondary rate limit|rate limit exceeded|abuse detection/iu;
const EXPLICIT_AUTH_DENIED_RE =
  /resource not accessible by integration|must have .* permission|bad credentials|not authorized|forbidden by integration|integration not allowed/iu;
const SSH_AUTH_ERROR_RE =
  /permission denied \(publickey\)|authentication failed|could not read from remote repository|host key verification failed/iu;
const SSH_ALREADY_EXISTS_RE =
  /already exists|reference already exists|cannot lock ref/iu;
const SSH_WORKFLOW_REFUSAL_RE = /refusing to allow.*workflow/iu;

function normalizeDeployKey(deployKey) {
  const normalized = String(deployKey ?? '')
    .replace(/\r\n/gu, '\n')
    .replace(/\\n/gu, '\n')
    .trim();
  if (!normalized) {
    throw new Error('DEPLOY_KEY_MISSING');
  }
  return `${normalized}\n`;
}

function writeAllSync(fd, buffer, position = 0) {
  let written = 0;
  while (written < buffer.length) {
    const n = writeSync(
      fd,
      buffer,
      written,
      buffer.length - written,
      position + written
    );
    if (n <= 0) {
      throw new Error('SSH_TEMP_FILE_SHORT_WRITE');
    }
    written += n;
  }
}

function writeExclusiveFile(filePath, content, { keepFd = false } = {}) {
  const bytes = Buffer.from(content, 'utf8');
  let fd;
  try {
    fd = openSync(filePath, 'wx', 0o600);
  } catch (error) {
    if (error?.code === 'EEXIST') {
      throw new Error(`SSH_TEMP_FILE_EXISTS:${filePath}`, { cause: error });
    }
    throw error;
  }
  try {
    writeAllSync(fd, bytes, 0);
    fsyncSync(fd);
  } catch (error) {
    try {
      closeSync(fd);
    } catch {
      // Best-effort close on write failure.
    }
    throw error;
  }
  if (!keepFd) {
    closeSync(fd);
    return { fd: null, byteLength: bytes.length };
  }
  return { fd, byteLength: bytes.length };
}

export function withTempSshMaterial(
  deployKey,
  fn,
  { mkdtemp = mkdtempSync } = {}
) {
  const keyText = normalizeDeployKey(deployKey);
  const dir = mkdtemp(join(tmpdir(), 'mf-ssh-'));
  const keyFile = join(dir, 'id_key');
  const knownHostsFile = join(dir, 'known_hosts');
  assert.match(dir, SAFE_TEMP_PATH_RE, 'Unsafe temporary SSH directory path');
  let keyHandle = null;
  try {
    keyHandle = writeExclusiveFile(keyFile, keyText, { keepFd: true });
    writeExclusiveFile(knownHostsFile, `${GITHUB_SSH_HOST_KEYS.join('\n')}\n`, {
      keepFd: false,
    });
    return fn({ dir, keyFile, knownHostsFile });
  } finally {
    if (keyHandle !== null) {
      try {
        writeAllSync(keyHandle.fd, Buffer.alloc(keyHandle.byteLength), 0);
        fsyncSync(keyHandle.fd);
      } catch {
        // Best-effort overwrite before close and unlink.
      } finally {
        try {
          closeSync(keyHandle.fd);
        } catch {
          // Best-effort close before unlink.
        }
      }
    }
    rmSync(dir, { recursive: true, force: true });
  }
}

export function verifyDeployKeyFingerprint({
  deployKey,
  expectedFingerprint = EXPECTED_DEPLOY_KEY_FINGERPRINT,
  execFileSync = nodeExecFileSync,
}) {
  return withTempSshMaterial(deployKey, ({ keyFile }) => {
    let stdout;
    try {
      stdout = execFileSync('ssh-keygen', ['-lf', keyFile, '-E', 'sha256'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 10_000,
      });
    } catch {
      throw new Error('DEPLOY_KEY_INVALID');
    }
    const match = SHA256_FINGERPRINT_RE.exec(String(stdout ?? ''));
    if (!match) throw new Error('DEPLOY_KEY_INVALID');
    const fingerprint = match[1];
    if (expectedFingerprint && fingerprint !== expectedFingerprint) {
      throw new Error(`DEPLOY_KEY_FINGERPRINT_MISMATCH:${fingerprint}`);
    }
    return { ok: true, fingerprint };
  });
}

function readExecStderr(error) {
  const stderr = error?.stderr;
  if (typeof stderr === 'string') return stderr;
  if (Buffer.isBuffer(stderr)) return stderr.toString('utf8');
  return error instanceof Error ? error.message : String(error ?? '');
}

export function pushReleaseTagViaSsh({
  deployKey,
  sha,
  tagRef,
  cwd = process.cwd(),
  remoteUrl = DEFAULT_SSH_REMOTE,
  httpsRemoteUrl = DEFAULT_HTTPS_REMOTE,
  execFileSync = nodeExecFileSync,
}) {
  assert.match(sha ?? '', SHA, 'Invalid 40-hex SHA for SSH tag push');
  const tagMatch = RELEASE_TAG_RE.exec(tagRef ?? '');
  assert.ok(tagMatch, `Disallowed SSH tag ref: ${tagRef}`);
  assert.equal(
    tagMatch[2],
    sha.slice(0, 12),
    'SSH tag sha12 does not match target SHA'
  );

  const safeBaseEnv = {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_NOSYSTEM: '1',
  };

  // Ensure the target commit object exists locally; fetch read-only over HTTPS
  // if main advanced after checkout (never using the SSH deploy key to fetch).
  let hasCommit = true;
  try {
    execFileSync('git', ['cat-file', '-e', `${sha}^{commit}`], {
      cwd,
      env: safeBaseEnv,
      stdio: ['ignore', 'ignore', 'ignore'],
      timeout: 10_000,
    });
  } catch {
    hasCommit = false;
  }
  if (!hasCommit) {
    try {
      execFileSync(
        'git',
        ['fetch', '--no-tags', '--filter=blob:none', httpsRemoteUrl, sha],
        {
          cwd,
          env: safeBaseEnv,
          stdio: ['ignore', 'pipe', 'pipe'],
          timeout: 30_000,
        }
      );
    } catch {
      return {
        ok: false,
        code: 'COMMIT_OBJECT_UNAVAILABLE',
        alreadyExists: false,
        rateLimited: false,
        authFailure: false,
        workflowPermissionRefused: false,
      };
    }
  }

  return withTempSshMaterial(deployKey, ({ dir, keyFile, knownHostsFile }) => {
    const sshCmd = [
      'ssh',
      '-F',
      '/dev/null',
      '-i',
      keyFile,
      '-o',
      'IdentitiesOnly=yes',
      '-o',
      'StrictHostKeyChecking=yes',
      '-o',
      'GlobalKnownHostsFile=/dev/null',
      '-o',
      `UserKnownHostsFile=${knownHostsFile}`,
      '-o',
      'BatchMode=yes',
      '-o',
      'ConnectTimeout=15',
    ].join(' ');

    try {
      execFileSync(
        'git',
        ['push', '--no-verify', '--atomic', remoteUrl, `${sha}:${tagRef}`],
        {
          cwd,
          env: {
            ...safeBaseEnv,
            HOME: dir,
            GIT_SSH_COMMAND: sshCmd,
          },
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          timeout: 30_000,
        }
      );
      return { ok: true };
    } catch (error) {
      const stderr = readExecStderr(error);
      if (SSH_ALREADY_EXISTS_RE.test(stderr)) {
        return {
          ok: false,
          alreadyExists: true,
          code: 'TAG_ALREADY_EXISTS',
          rateLimited: false,
          authFailure: false,
          workflowPermissionRefused: false,
        };
      }
      if (SSH_WORKFLOW_REFUSAL_RE.test(stderr)) {
        return {
          ok: false,
          alreadyExists: false,
          code: 'WORKFLOW_PERMISSION_REFUSED',
          rateLimited: false,
          authFailure: false,
          workflowPermissionRefused: true,
        };
      }
      if (SSH_AUTH_ERROR_RE.test(stderr)) {
        return {
          ok: false,
          alreadyExists: false,
          code: 'SSH_AUTH_FAILED',
          rateLimited: false,
          authFailure: true,
          workflowPermissionRefused: false,
        };
      }
      if (/remote rejected/iu.test(stderr)) {
        return {
          ok: false,
          alreadyExists: false,
          code: 'SSH_REMOTE_REJECTED',
          rateLimited: false,
          authFailure: false,
          workflowPermissionRefused: false,
        };
      }
      return {
        ok: false,
        alreadyExists: false,
        code: 'SSH_TAG_PUSH_FAILED',
        rateLimited: false,
        authFailure: false,
        workflowPermissionRefused: false,
      };
    }
  });
}

export function checkLocalGitAncestor({
  base,
  head,
  cwd = process.cwd(),
  execFileSync = nodeExecFileSync,
}) {
  if (!SHA.test(base) || !SHA.test(head))
    return { known: false, ancestor: false };
  if (base === head) return { known: true, ancestor: true };
  const opts = {
    cwd,
    env: {
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      GIT_TERMINAL_PROMPT: '0',
      GIT_CONFIG_NOSYSTEM: '1',
    },
    stdio: ['ignore', 'ignore', 'ignore'],
    timeout: 10_000,
  };
  try {
    execFileSync('git', ['cat-file', '-e', `${base}^{commit}`], opts);
    execFileSync('git', ['cat-file', '-e', `${head}^{commit}`], opts);
  } catch {
    return { known: false, ancestor: false };
  }
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', base, head], opts);
    return { known: true, ancestor: true };
  } catch (error) {
    if (error && typeof error === 'object' && error.status === 1) {
      return { known: true, ancestor: false };
    }
    return { known: false, ancestor: false };
  }
}

export function isWorkflowPermissionRefusal(status, parsed) {
  if (status !== 403 && status !== 422) return false;
  const msg = String(parsed?.message ?? '').toLowerCase();
  return (
    msg.includes('workflows') &&
    (msg.includes('permission') || msg.includes('.github/workflows'))
  );
}

export function isRateLimitedResponse(status, headers, parsed) {
  if (status === 429) return true;
  if (status !== 403) return false;
  const remaining = headers?.get?.('x-ratelimit-remaining');
  const retryAfter = headers?.get?.('retry-after');
  if (remaining === '0' || Boolean(retryAfter)) return true;
  return SECONDARY_RATE_LIMIT_RE.test(String(parsed?.message ?? ''));
}

export function isExplicitPermissionDenied(status, parsed) {
  if (status !== 403) return false;
  if (isWorkflowPermissionRefusal(status, parsed)) return false;
  const msg = String(parsed?.message ?? '');
  if (SECONDARY_RATE_LIMIT_RE.test(msg)) return false;
  return EXPLICIT_AUTH_DENIED_RE.test(msg);
}

export function parseRetryAfterMs(headers) {
  const raw = headers?.get?.('retry-after');
  if (!raw) return 180_000;
  const seconds = Number(raw);
  return Number.isFinite(seconds) && seconds > 0
    ? Math.min(15 * 60_000, Math.max(60_000, seconds * 1000))
    : 180_000;
}

export async function fetchOidcToken(env, fetchImpl = globalThis.fetch) {
  const url = env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const bearer = env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  assert.ok(url && bearer, 'OIDC token unavailable');
  const sep = url.includes('?') ? '&' : '?';
  const res = await fetchImpl(`${url}${sep}audience=${MAIN_FOLLOW_AUDIENCE}`, {
    headers: { Authorization: `Bearer ${bearer}` },
    signal: AbortSignal.timeout(15_000),
  });
  assert.ok(res.ok, `OIDC request failed: ${res.status}`);
  const data = await res.json();
  assert.ok(typeof data?.value === 'string', 'Missing OIDC JWT');
  return data.value;
}
