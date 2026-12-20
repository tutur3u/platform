import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  constants as fsConstants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
} from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defaultLegacyRedirectStatus } from '../packages/utils/src/legacy-redirect-defaults.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

const DEFAULT_RECEIPT_FS = {
  constants: fsConstants,
  lstatSync,
  openSync,
  fstatSync,
  readFileSync,
  closeSync,
};

/**
 * Reads a QA evidence receipt file from `dirPath`.
 *
 * Security model: Node.js does not expose `openat(2)` to anchor file opens to a
 * directory descriptor, so the `lstat`/`O_DIRECTORY|O_NOFOLLOW`/`fstat` and
 * before/after directory `dev`/`ino` checks act as defense in depth against
 * symlink escapes and directory replacement. Content integrity is authoritative:
 * callers pin `promotion.evidenceSha256`, hash the exact `Buffer` returned from
 * this opened `fd`, and parse that same verified buffer, so even a transient
 * A->B->A directory swap can never supply unauthorized content.
 *
 * Trust root: the promotion record (the pinned `evidenceSha256` hash,
 * `qaEvidenceId`, and `reviewedHead`) must itself come from the reviewed commit
 * or reviewed QA evidence; its trust root is separate from the receipt file on
 * disk.
 */
export function readRegularReceiptFile(
  dirPath,
  fileName,
  relPath,
  declPath,
  fsApi = DEFAULT_RECEIPT_FS
) {
  if (
    typeof fsApi.constants?.O_NOFOLLOW !== 'number' ||
    fsApi.constants.O_NOFOLLOW === 0 ||
    typeof fsApi.constants?.O_DIRECTORY !== 'number'
  ) {
    throw new Error(
      'Platform lacks O_NOFOLLOW/O_DIRECTORY support; refusing to read QA evidence receipt'
    );
  }
  let dirBefore;
  try {
    dirBefore = fsApi.lstatSync(dirPath);
  } catch {
    throw new Error(
      `Missing QA evidence receipt ${relPath} for 301 status in ${declPath}`
    );
  }
  if (dirBefore.isSymbolicLink() || !dirBefore.isDirectory()) {
    throw new Error(
      `QA evidence directory apps/gateway/redirect-qa must be a real directory (symlinks are forbidden)`
    );
  }
  let dirFd;
  try {
    dirFd = fsApi.openSync(
      dirPath,
      fsApi.constants.O_RDONLY |
        fsApi.constants.O_DIRECTORY |
        fsApi.constants.O_NOFOLLOW
    );
  } catch {
    throw new Error(
      `QA evidence directory apps/gateway/redirect-qa could not be opened safely (symlinks are forbidden)`
    );
  }
  try {
    const dirFdStat = fsApi.fstatSync(dirFd);
    if (
      !dirFdStat.isDirectory() ||
      dirFdStat.dev !== dirBefore.dev ||
      dirFdStat.ino !== dirBefore.ino
    ) {
      throw new Error(
        `QA evidence directory apps/gateway/redirect-qa was replaced during open`
      );
    }
    const receiptPath = `${dirPath}/${fileName}`;
    let lst;
    try {
      lst = fsApi.lstatSync(receiptPath);
    } catch {
      throw new Error(
        `Missing QA evidence receipt ${relPath} for 301 status in ${declPath}`
      );
    }
    if (lst.isSymbolicLink() || !lst.isFile()) {
      throw new Error(
        `QA evidence receipt ${relPath} must be a regular file (symlinks are forbidden)`
      );
    }
    let fd;
    try {
      fd = fsApi.openSync(
        receiptPath,
        fsApi.constants.O_RDONLY | fsApi.constants.O_NOFOLLOW
      );
    } catch {
      throw new Error(
        `QA evidence receipt ${relPath} could not be opened safely (symlinks are forbidden)`
      );
    }
    try {
      const fst = fsApi.fstatSync(fd);
      if (!fst.isFile() || fst.ino !== lst.ino || fst.dev !== lst.dev) {
        throw new Error(
          `QA evidence receipt ${relPath} must be an unchanged regular file`
        );
      }
      const raw = fsApi.readFileSync(fd);
      // Re-verify the directory identity at dirPath after opening & reading
      // the file so any directory replacement / symlink swap is caught.
      let dirAfter;
      try {
        dirAfter = fsApi.lstatSync(dirPath);
      } catch {
        throw new Error(
          `QA evidence directory apps/gateway/redirect-qa was replaced during receipt verification`
        );
      }
      if (
        dirAfter.isSymbolicLink() ||
        !dirAfter.isDirectory() ||
        dirAfter.dev !== dirFdStat.dev ||
        dirAfter.ino !== dirFdStat.ino
      ) {
        throw new Error(
          `QA evidence directory apps/gateway/redirect-qa was replaced during receipt verification`
        );
      }
      return raw;
    } finally {
      fsApi.closeSync(fd);
    }
  } finally {
    fsApi.closeSync(dirFd);
  }
}

export function verifyReviewedHeadInRepo(reviewedHead, relPath) {
  let objectType;
  try {
    objectType = execFileSync('git', ['cat-file', '-t', reviewedHead], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    throw new Error(
      `QA evidence reviewedHead ${reviewedHead} in ${relPath} is not a valid commit in this repository`
    );
  }
  if (objectType !== 'commit') {
    throw new Error(
      `QA evidence reviewedHead ${reviewedHead} in ${relPath} is not a commit object (found ${objectType})`
    );
  }
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', reviewedHead, 'HEAD'], {
      cwd: ROOT,
      stdio: 'ignore',
    });
  } catch {
    throw new Error(
      `QA evidence reviewedHead ${reviewedHead} in ${relPath} is not an ancestor of HEAD`
    );
  }
}

export function resolveLiveServingStatuses(pin) {
  const statuses = new Map();
  if (!isPlainObject(pin) || !isPlainObject(pin.vars)) return statuses;
  assertAllStatusKeysCanonical(pin.vars, 'live preimage vars');
  for (const app of redirectAppList(
    pin.vars.SUBDOMAIN_REDIRECT_APPS,
    'live.vars.SUBDOMAIN_REDIRECT_APPS'
  )) {
    const key = canonicalStatusKeyForApp(app);
    statuses.set(app, pin.vars[key] ?? defaultLegacyRedirectStatus(app));
  }
  return statuses;
}

const QA_EVIDENCE_ID = /^QA-[A-Z][A-Z0-9-]*-\d{3,}$/u;
const SHA256_HEX = /^[0-9a-f]{64}$/u;
const GIT_SHA = /^[0-9a-f]{40}$/u;

export function verifyQaPromotionRecord(promotion, app, path, qaDir) {
  if (!promotion || typeof promotion !== 'object' || Array.isArray(promotion))
    throw new Error(`Missing promotion.qaEvidenceId for 301 status in ${path}`);
  const promotionExtra = Object.keys(promotion).filter(
    (k) =>
      k !== 'qaEvidenceId' && k !== 'evidenceSha256' && k !== 'reviewedHead'
  );
  if (promotionExtra.length > 0)
    throw new Error(
      `Unexpected promotion keys in ${path}: ${promotionExtra.join(', ')}`
    );
  if (
    typeof promotion.qaEvidenceId !== 'string' ||
    promotion.qaEvidenceId.length > 64 ||
    !QA_EVIDENCE_ID.test(promotion.qaEvidenceId)
  )
    throw new Error(`Invalid promotion.qaEvidenceId for 301 status in ${path}`);
  if (
    typeof promotion.evidenceSha256 !== 'string' ||
    !SHA256_HEX.test(promotion.evidenceSha256)
  )
    throw new Error(
      `Invalid promotion.evidenceSha256 for 301 status in ${path}`
    );
  if (
    typeof promotion.reviewedHead !== 'string' ||
    !GIT_SHA.test(promotion.reviewedHead)
  )
    throw new Error(
      `Missing or invalid promotion.reviewedHead for 301 status in ${path}`
    );
  const receiptRelPath = `apps/gateway/redirect-qa/${promotion.qaEvidenceId}.json`;
  const rawReceipt = readRegularReceiptFile(
    qaDir,
    `${promotion.qaEvidenceId}.json`,
    receiptRelPath,
    path
  );
  // The promotion record (the pinned SHA-256 hash) must come from the
  // reviewed commit or QA evidence; its trust root is separate from the
  // receipt file on disk.
  const actualSha = createHash('sha256').update(rawReceipt).digest('hex');
  if (actualSha !== promotion.evidenceSha256)
    throw new Error(
      `QA evidence receipt SHA-256 mismatch for ${receiptRelPath} in ${path}`
    );
  let receipt;
  try {
    receipt = JSON.parse(rawReceipt.toString('utf8'));
  } catch {
    throw new Error(`Invalid JSON in QA evidence receipt ${receiptRelPath}`);
  }
  if (
    !receipt ||
    typeof receipt !== 'object' ||
    Array.isArray(receipt) ||
    receipt.id !== promotion.qaEvidenceId
  )
    throw new Error(
      `QA evidence receipt id mismatch in ${receiptRelPath} for ${path}`
    );
  if (receipt.app !== app)
    throw new Error(
      `QA evidence receipt app mismatch in ${receiptRelPath} for ${app}`
    );
  if (receipt.status !== '301' || receipt.verdict !== 'pass')
    throw new Error(
      `QA evidence receipt did not approve 301 promotion in ${receiptRelPath}`
    );
  if (
    typeof receipt.reviewedHead !== 'string' ||
    !GIT_SHA.test(receipt.reviewedHead) ||
    receipt.reviewedHead !== promotion.reviewedHead
  )
    throw new Error(
      `QA evidence receipt reviewedHead mismatch in ${receiptRelPath}`
    );
  verifyReviewedHeadInRepo(promotion.reviewedHead, receiptRelPath);
}

const REDIRECT_APP_LABEL = /^[a-z](?:[a-z0-9]|-(?=[a-z0-9]))*$/u;

export function redirectAppList(value, label = 'SUBDOMAIN_REDIRECT_APPS') {
  if (typeof value !== 'string') {
    throw new Error(`Invalid ${label}: expected comma-separated string`);
  }
  if (!value.trim()) return [];
  const apps = [];
  const seen = new Set();
  for (const part of value.split(',')) {
    const app = part.trim();
    if (!app || !REDIRECT_APP_LABEL.test(app)) {
      throw new Error(`Malformed ${label} entry: ${JSON.stringify(part)}`);
    }
    if (seen.has(app)) {
      throw new Error(`Duplicate ${label} entry: ${app}`);
    }
    seen.add(app);
    apps.push(app);
  }
  return apps;
}

const CANONICAL_STATUS_KEY =
  /^([A-Z](?:[A-Z0-9]|_(?=[A-Z0-9]))*)_LEGACY_REDIRECT_STATUS$/u;
const INVALID_VAR_KEY_CHARS = /[\s\p{Cc}\p{Cf}]/u;

export function canonicalStatusKeyForApp(app) {
  return `${legacyKey(app)}_LEGACY_REDIRECT_STATUS`;
}

export function assertCanonicalStatusKey(name, source) {
  const looksLikeStatusKey = name
    .trim()
    .toUpperCase()
    .endsWith('_LEGACY_REDIRECT_STATUS');
  if (INVALID_VAR_KEY_CHARS.test(name)) {
    throw new Error(
      `Invalid redirect var key with whitespace or control characters ${JSON.stringify(name)} in ${source}`
    );
  }
  if (!looksLikeStatusKey) return null;
  const match = CANONICAL_STATUS_KEY.exec(name);
  if (!match) {
    throw new Error(
      `Noncanonical legacy redirect status key ${JSON.stringify(name)} in ${source}`
    );
  }
  const app = match[1].toLowerCase().replace(/_/gu, '-');
  if (!REDIRECT_APP_LABEL.test(app) || canonicalStatusKeyForApp(app) !== name) {
    throw new Error(
      `Noncanonical legacy redirect status key ${JSON.stringify(name)} in ${source}`
    );
  }
  return app;
}

export function assertAllStatusKeysCanonical(varsObj, source) {
  if (!isPlainObject(varsObj)) return;
  for (const name of Object.keys(varsObj)) {
    assertCanonicalStatusKey(name, source);
  }
}

function promotedAppFromStatusVar(name) {
  const match = CANONICAL_STATUS_KEY.exec(name);
  if (!match) return null;
  const app = match[1].toLowerCase().replace(/_/gu, '-');
  return REDIRECT_APP_LABEL.test(app) && canonicalStatusKeyForApp(app) === name
    ? app
    : null;
}

function exactRedirectBinding(entry) {
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(entry ?? {}).sort(([a], [b]) => (a < b ? -1 : 1))
    )
  );
}

/**
 * Compare a rendered legacy-redirect config against the pinned live preimage
 * and any reviewed additions. Fails on dropped live apps/bindings/vars,
 * unreviewed additions, dropped reviewed status vars/apps/bindings, or stale
 * legacy status vars.
 */
export function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function redirectPreimageProblems(
  config,
  live,
  {
    additions,
    allowUnreviewedAdditions = false,
    verifiedPromotions = new Set(),
  } = {}
) {
  const problems = [];
  if (
    !isPlainObject(live) ||
    live.worker !== 'tuturuuu-apex-redirect' ||
    !isPlainObject(live.version) ||
    typeof live.version.id !== 'string' ||
    !live.version.id.trim() ||
    !isPlainObject(live.vars) ||
    !Array.isArray(live.services)
  ) {
    return ['incomplete live preimage pin'];
  }
  const vars = config?.vars ?? {};
  const services = Array.isArray(config?.services) ? config.services : [];
  assertAllStatusKeysCanonical(live.vars, 'live preimage vars');
  assertAllStatusKeysCanonical(vars, 'rendered redirect vars');
  if (isPlainObject(additions?.vars)) {
    assertAllStatusKeysCanonical(additions.vars, 'reviewedAdditions.vars');
  }
  const liveApps = redirectAppList(
    live.vars.SUBDOMAIN_REDIRECT_APPS,
    'live.vars.SUBDOMAIN_REDIRECT_APPS'
  );
  let apps = [];
  if (typeof vars.SUBDOMAIN_REDIRECT_APPS !== 'string') {
    problems.push(
      `SUBDOMAIN_REDIRECT_APPS is ${JSON.stringify(vars.SUBDOMAIN_REDIRECT_APPS)}`
    );
  } else {
    apps = redirectAppList(
      vars.SUBDOMAIN_REDIRECT_APPS,
      'rendered SUBDOMAIN_REDIRECT_APPS'
    );
  }
  const additionsVars = isPlainObject(additions?.vars) ? additions.vars : null;
  for (const [name, value] of Object.entries(live.vars)) {
    if (name === 'SUBDOMAIN_REDIRECT_APPS' || vars[name] === value) continue;
    const promotedApp = promotedAppFromStatusVar(name);
    const isAuthorisedPromotion =
      promotedApp !== null &&
      liveApps.includes(promotedApp) &&
      value === '307' &&
      vars[name] === '301' &&
      verifiedPromotions.has(promotedApp) &&
      additionsVars?.[name] === '301';
    if (!isAuthorisedPromotion) {
      problems.push(`${name} is ${JSON.stringify(vars[name])}, live ${value}`);
    }
  }
  for (const app of liveApps)
    if (!apps.includes(app))
      problems.push(`SUBDOMAIN_REDIRECT_APPS drops live app ${app}`);
  for (const entry of live.services) {
    const matches = services.filter(({ binding }) => binding === entry.binding);
    if (
      matches.length !== 1 ||
      exactRedirectBinding(matches[0]) !== exactRedirectBinding(entry)
    )
      problems.push(
        `${entry.binding} must bind exactly ${entry.service}, found ${JSON.stringify(matches)}`
      );
  }
  if (allowUnreviewedAdditions) return problems;
  if (
    !isPlainObject(additions) ||
    !Array.isArray(additions.apps) ||
    !isPlainObject(additions.vars) ||
    !Array.isArray(additions.services) ||
    typeof additions.reason !== 'string' ||
    !additions.reason.trim()
  ) {
    problems.push('incomplete pin: missing or invalid reviewedAdditions');
    return problems;
  }
  for (const app of apps)
    if (!liveApps.includes(app) && !additions.apps.includes(app))
      problems.push(`SUBDOMAIN_REDIRECT_APPS adds unreviewed app ${app}`);
  for (const app of additions.apps)
    if (!apps.includes(app))
      problems.push(`SUBDOMAIN_REDIRECT_APPS misses reviewed app ${app}`);
  for (const [name, value] of Object.entries(vars))
    if (!Object.hasOwn(live.vars, name) && additions.vars[name] !== value)
      problems.push(`unreviewed var ${name}=${JSON.stringify(value)}`);
  for (const [name, expected] of Object.entries(additions.vars)) {
    if (Object.hasOwn(live.vars, name)) {
      const promotedApp = promotedAppFromStatusVar(name);
      const isAuthorisedPromotion =
        promotedApp !== null &&
        liveApps.includes(promotedApp) &&
        live.vars[name] === '307' &&
        expected === '301' &&
        verifiedPromotions.has(promotedApp);
      if (!isAuthorisedPromotion) {
        problems.push(
          `unauthorised live var override ${name}=${JSON.stringify(expected)} (live ${JSON.stringify(live.vars[name])})`
        );
      } else if (vars[name] !== '301') {
        problems.push(
          `reviewed var ${name} is ${JSON.stringify(vars[name])}, expected "301"`
        );
      }
    } else if (vars[name] !== expected) {
      problems.push(
        `reviewed var ${name} is ${JSON.stringify(vars[name])}, expected ${JSON.stringify(expected)}`
      );
    }
  }
  const known = new Set(
    [...live.services, ...additions.services].map(exactRedirectBinding)
  );
  const renderedBindings = new Set(services.map(exactRedirectBinding));
  for (const entry of services)
    if (!known.has(exactRedirectBinding(entry)))
      problems.push(`unreviewed binding ${entry.binding}=${entry.service}`);
  for (const entry of additions.services)
    if (!renderedBindings.has(exactRedirectBinding(entry)))
      problems.push(
        `missing reviewed binding ${entry.binding}=${entry.service}`
      );
  return problems;
}

export function legacyKey(app) {
  return app.replace(/-/gu, '_').toUpperCase();
}

export function legacyBindingName(app) {
  return `APP_${legacyKey(app)}`;
}
