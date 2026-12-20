#!/usr/bin/env node
// Prints Web's active-mount list (NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS):
// the app names of the mounts committed in apps/gateway/wrangler.jsonc,
// resolved through the shared-origin registry (packages/utils app-mounts.ts),
// aliases and the committed Apex activation included. Node only, no dependencies, so a fresh checkout can run
// it before `bun install`.
//
// Fails closed: a committed mount that resolves to no registered app and is
// not a known session-less mount exits non-zero, as does an empty list.
//
//   node scripts/active-app-mounts.mjs
//   node scripts/active-app-mounts.mjs --live <version.json>
//   node scripts/active-app-mounts.mjs --verify-mount /<app> --receipt <signed.json>
//   node scripts/active-app-mounts.mjs --render-redirect
//   node scripts/active-app-mounts.mjs --check-redirect-preimage [preimage.json]
//   node scripts/active-app-mounts.mjs --render-tasks-redirect [--permanent]
//
// `--live` takes a captured gateway version (the Workers versions API result,
// or its `result`) and exits non-zero unless every committed mount path is
// present in the capture. --verify-mount checks current serving deployments
// and a signed-in acceptance receipt using the protected read credential.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  constants as fsConstants,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
} from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defaultLegacyRedirectStatus } from '../packages/utils/src/legacy-redirect-defaults.mjs';
import { APEX_MIGRATION } from './apex-migration.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const CONFIG = `${ROOT}apps/gateway/wrangler.jsonc`;
export const gatewayConfigPath = CONFIG.slice(ROOT.length);
export const REDIRECT_CONFIG = CONFIG.replace(
  /\.jsonc$/u,
  '.subdomain-redirect.jsonc'
);
export const REDIRECT_LIVE_PREIMAGE = `${ROOT}apps/gateway/redirect-live-preimage.json`;
export const REDIRECT_QA_DIR = `${ROOT}apps/gateway/redirect-qa`;
const WAVE_THREE_REDIRECT_APPS = ['learn', 'teach', 'nova', 'admin'];
// Apps whose legacy host joins the redirect through a declaration in
// apps/gateway/redirect-apps/<app>.json: `service` names the bound Worker and
// optional `status` ('307' canary, '301' after signed-in QA) renders
// `<APP>_LEGACY_REDIRECT_STATUS`.
export const DECLARED_REDIRECT_APPS = [
  ...WAVE_THREE_REDIRECT_APPS,
  'chat',
  'cms',
  'inventory',
  'pay',
  'store',
  'stores',
  'storefronts',
  'storefront',
];
const LEGACY_REDIRECT_STATUSES = new Set(['301', '307']);
const QA_EVIDENCE_ID = /^QA-[A-Z][A-Z0-9-]*-\d{3,}$/u;
const SHA256_HEX = /^[0-9a-f]{64}$/u;
const GIT_SHA = /^[0-9a-f]{40}$/u;
const REGISTRY = `${ROOT}packages/utils/src/app-mounts.ts`;

// This CLI also runs from CommonJS-oriented checkouts. Read the one literal
// switch without loading the TypeScript module into the CLI's stderr stream.
const activation =
  /^export const APEX_MIGRATION_ACTIVE = (true|false);$/mu.exec(
    readFileSync(REGISTRY, 'utf8')
  );
if (!activation) throw new Error('Invalid Apex migration activation switch');
export const apexMigrationActive = activation[1] === 'true';

/**
 * Mounted Workers that have no `/<base>/verify-token` route (no signed-in
 * app, or none yet): Web never returns a login to them, so they are never
 * listed. Apps is a public catalogue; Tools moves out of this set once it
 * serves /tools/verify-token.
 */
export const SESSIONLESS_MOUNTS = new Set([
  '/roadmap',
  '/lms',
  '/tools',
  '/apps',
  '/external',
  '/playground',
]);

/**
 * Mounts the gateway routes before Web links to them. Web's switcher and
 * logins keep the app's subdomain until the mount passes signed-in
 * acceptance; the app's next change removes it here so Web lists it. A web
 * family can publish before the gateway in a production round, so listing a
 * mount in the same change as its gateway write could send Web links to a
 * path that is not live yet.
 */
export const WEB_ACTIVATION_APPS = Object.freeze([
  'ai',
  'chat',
  'cms',
  'drive',
  'forms',
  'git',
  'inventory',
  'storefront',
  'track',
  'whiteboards',
  'wiki',
]);

export function pendingWebMounts(
  read = (app) =>
    readFileSync(`${ROOT}scripts/web-mount-activations/${app}.txt`, 'utf8')
) {
  return new Set(
    WEB_ACTIVATION_APPS.flatMap((app) => {
      const state = read(app).trim();
      if (state === 'pending') return [`/${app}`];
      if (state === 'active') return [];
      throw new Error(`Invalid Web activation state for ${app}`);
    })
  );
}

/** Parses JSONC: line and block comments and trailing commas. */
export function parseJsonc(text) {
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (inString) {
      out += char;
      if (char === '\\') out += text[++i] ?? '';
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      out += char;
    } else if (char === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (char === '/' && text[i + 1] === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i++;
    } else out += char;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/gu, '$1'));
}

/** The committed mount bases, e.g. `/admin` for `/admin,/admin/*`. */
export function committedMountBases(config) {
  const paths = String(config.vars?.GATEWAY_MOUNTED_PATHS ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  return [...new Set(paths.map((path) => path.replace(/\/\*$/u, '')))];
}

/** App names for `bases`, in registry order; throws on an unresolved base. */
export function resolveActiveMounts(
  bases,
  registry,
  active = apexMigrationActive,
  pending = pendingWebMounts()
) {
  const byBase = new Map();
  for (const app of Object.keys(registry.ONE_ORIGIN_APP_BASE_PATHS))
    for (const base of registry.getAppMountBasePaths(app))
      byBase.set(base, app);
  const apps = new Set();
  const unresolved = [];
  for (const base of bases) {
    if (
      SESSIONLESS_MOUNTS.has(base) ||
      pending.has(base) ||
      (!active && base === '/worlds')
    )
      continue;
    const app = byBase.get(base);
    if (app) apps.add(app);
    else unresolved.push(base);
  }
  if (unresolved.length)
    throw new Error(
      `Committed gateway mounts resolve to no registered app: ${unresolved.join(', ')}`
    );
  if (!apps.size) throw new Error('No committed mount resolves to an app');
  return Object.keys(registry.ONE_ORIGIN_APP_BASE_PATHS).filter((app) =>
    apps.has(app)
  );
}

function versionBindings(version) {
  const result = version.result ?? version;
  return result.resources?.bindings ?? result.bindings ?? [];
}

/** Committed mount paths missing from a captured live gateway version. */
export function missingLivePaths(config, version) {
  const bindings = versionBindings(version);
  const live = new Set(
    String(
      bindings.find((binding) => binding.name === 'GATEWAY_MOUNTED_PATHS')
        ?.text ?? ''
    )
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean)
  );
  return String(config.vars?.GATEWAY_MOUNTED_PATHS ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((path) => path && !live.has(path));
}

/** Confirm a version carries the exact two paths and service target. */
export function verifyMountBindings(config, version, base) {
  if (!/^\/[a-z][a-z0-9-]*$/u.test(base)) {
    throw new Error('Expected one mount base such as /drive');
  }
  const paths = [base, `${base}/*`];
  const bindingName = `MOUNT_${base.slice(1).toUpperCase().replaceAll('-', '_')}`;
  const expected = config.services?.find(
    ({ binding }) => binding === bindingName
  );
  const committed = config.vars?.GATEWAY_MOUNTED_PATHS?.split(',') ?? [];
  if (!expected || !paths.every((path) => committed.includes(path))) {
    throw new Error(`${base}: missing committed mount pair or service`);
  }
  const bindings = versionBindings(version).filter(({ name }) =>
    [bindingName, 'GATEWAY_MOUNTED_PATHS'].includes(name)
  );
  const [actual] = bindings.filter(({ name }) => name === bindingName);
  const flags = bindings.find(({ name }) => name === 'GATEWAY_MOUNTED_PATHS');
  if (
    bindings.length !== 2 ||
    flags?.type !== 'plain_text' ||
    missingLivePaths(
      { vars: { GATEWAY_MOUNTED_PATHS: paths.join(',') } },
      version
    ).length > 0 ||
    actual?.type !== 'service' ||
    actual.service !== expected.service ||
    (actual.environment ?? 'production') !==
      (expected.environment ?? 'production') ||
    actual.entrypoint !== expected.entrypoint
  ) {
    throw new Error(
      `${base}: exact mount path pair and ${bindingName} are not live on the gateway`
    );
  }
}

function addRouting(config, { flag, entries, prefix, values }) {
  const settings = new Set(config.vars[flag].split(',').filter(Boolean));
  const services = new Map(
    config.services.map((entry) => [entry.binding, entry])
  );
  for (const [app, service] of Object.entries(entries)) {
    for (const value of values(app)) settings.add(value);
    const binding = `${prefix}_${app.toUpperCase()}`;
    services.set(binding, { binding, service });
  }
  return {
    ...config,
    vars: { ...config.vars, [flag]: [...settings].join(',') },
    services: [...services.values()],
  };
}

/** Add the coordinated mount batch to a deployment only when activated. */
export function withApexGatewayConfig(config, active = apexMigrationActive) {
  return active
    ? addRouting(config, {
        flag: 'GATEWAY_MOUNTED_PATHS',
        entries: APEX_MIGRATION.mounts,
        prefix: 'MOUNT',
        values: (app) => [`/${app}`, `/${app}/*`],
      })
    : config;
}

/** Committed gateway routing after applying the shared activation switch. */
export function readCommittedConfig(active = apexMigrationActive) {
  return withApexGatewayConfig(
    parseJsonc(readFileSync(CONFIG, 'utf8')),
    active
  );
}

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

function verifyReviewedHeadInRepo(reviewedHead, relPath) {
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

function resolveLiveServingStatuses(pin) {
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

function readRedirectConfigInternal(
  active = apexMigrationActive,
  { pinPath = REDIRECT_LIVE_PREIMAGE, livePin } = {}
) {
  const config = parseJsonc(readFileSync(REDIRECT_CONFIG, 'utf8'));
  if (isPlainObject(config.vars)) {
    assertAllStatusKeysCanonical(config.vars, REDIRECT_CONFIG);
  }
  const resolvedPin = livePin ?? JSON.parse(readFileSync(pinPath, 'utf8'));
  const liveStatuses = resolveLiveServingStatuses(resolvedPin);
  // The committed allowlist is merged with declarations; promotion eligibility
  // is decided solely from the trusted live baseline pin.
  const apps = redirectAppList(
    config.vars?.SUBDOMAIN_REDIRECT_APPS ?? '',
    'committed SUBDOMAIN_REDIRECT_APPS'
  );
  const committedApps = new Set(apps);
  const verifiedPromotions = new Set();
  const allowedDeclared = new Set(DECLARED_REDIRECT_APPS);
  let declarationFiles = [];
  try {
    declarationFiles = readdirSync(`${ROOT}apps/gateway/redirect-apps`)
      .filter((entry) => entry.endsWith('.json'))
      .sort();
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  for (const file of declarationFiles) {
    const app = file.slice(0, -'.json'.length);
    if (!allowedDeclared.has(app))
      throw new Error(`Unregistered legacy redirect declaration ${file}`);
  }
  const declared = [];
  for (const app of DECLARED_REDIRECT_APPS) {
    const path = `${ROOT}apps/gateway/redirect-apps/${app}.json`;
    let declaration;
    try {
      declaration = JSON.parse(readFileSync(path, 'utf8'));
    } catch (error) {
      if (error?.code === 'ENOENT') continue;
      throw error;
    }
    const binding = legacyBindingName(app);
    if (typeof declaration?.service !== 'string' || !declaration.service.trim())
      throw new Error(`Missing ${binding} legacy redirect binding in ${path}`);
    const { status, promotion, notes, ...service } = declaration;
    const extraKeys = Object.keys(service).filter((key) => key !== 'service');
    if (extraKeys.length > 0)
      throw new Error(`Unexpected keys in ${path}: ${extraKeys.join(', ')}`);
    if (notes !== undefined && (typeof notes !== 'string' || !notes.trim()))
      throw new Error(`Invalid notes field in ${path}`);
    const key = `${legacyKey(app)}_LEGACY_REDIRECT_STATUS`;
    const defaultStatus = defaultLegacyRedirectStatus(app);
    const isCommitted = committedApps.has(app);
    const liveStatus = liveStatuses.get(app);
    const isLiveServing301 = liveStatus === '301';
    if (!isLiveServing301 && status === undefined)
      throw new Error(
        `Missing status in ${path}; apps not already serving live at 301 require "307" or a verifiable QA promotion record for "301"`
      );
    if (status !== undefined) {
      if (!LEGACY_REDIRECT_STATUSES.has(status))
        throw new Error(`Invalid legacy redirect status in ${path}`);
      if (!isLiveServing301 && status === '301') {
        if (
          !promotion ||
          typeof promotion !== 'object' ||
          Array.isArray(promotion)
        )
          throw new Error(
            `Missing promotion.qaEvidenceId for 301 status in ${path}`
          );
        const promotionExtra = Object.keys(promotion).filter(
          (k) =>
            k !== 'qaEvidenceId' &&
            k !== 'evidenceSha256' &&
            k !== 'reviewedHead'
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
          throw new Error(
            `Invalid promotion.qaEvidenceId for 301 status in ${path}`
          );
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
          REDIRECT_QA_DIR,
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
          throw new Error(
            `Invalid JSON in QA evidence receipt ${receiptRelPath}`
          );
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
        if (config.vars[key] === '307')
          throw new Error(`Stale ${key}=307 in ${path}`);
        verifiedPromotions.add(app);
      } else if (promotion !== undefined) {
        throw new Error(
          `Unexpected promotion record for ${status} status in ${path}`
        );
      }
      // A serving app keeps its effective status: its committed variable, or
      // the Worker default (307 for Tasks, 301 otherwise).
      const effective =
        config.vars[key] ?? (isCommitted ? defaultStatus : undefined);
      if (effective !== undefined && effective !== status)
        throw new Error(`Conflicting ${key} in ${path}`);
      if (config.vars[key] === undefined && !isCommitted)
        config.vars[key] = status;
    } else if (promotion !== undefined) {
      throw new Error(`Unexpected promotion record without status in ${path}`);
    } else if (
      config.vars[key] !== undefined &&
      config.vars[key] !== defaultStatus
    ) {
      // Refuse any surviving committed canary var (e.g. a stale 307).
      throw new Error(`Stale ${key}=${config.vars[key]} in ${path}`);
    }
    if (!apps.includes(app)) apps.push(app);
    declared.push(app);
    // A declared app that is already serving keeps its committed binding; a
    // declaration naming another Worker for it is refused, never merged.
    const committed = config.services.filter(
      (entry) => entry.binding === binding
    );
    if (committed.length === 0) config.services.push({ ...service, binding });
    else if (
      committed.length !== 1 ||
      Object.keys(service).length !== 1 ||
      Object.keys(committed[0]).length !== 2 ||
      committed[0].service !== service.service
    )
      throw new Error(
        `Conflicting ${binding} legacy redirect binding in ${path}`
      );
  }
  // Enforce the trusted live baseline across every committed or declared app
  // (closing any bypass via direct edits to wrangler.subdomain-redirect.jsonc).
  for (const app of apps) {
    const key = `${legacyKey(app)}_LEGACY_REDIRECT_STATUS`;
    const defaultStatus = defaultLegacyRedirectStatus(app);
    const effectiveStatus = config.vars[key] ?? defaultStatus;
    if (
      effectiveStatus === '301' &&
      liveStatuses.get(app) !== '301' &&
      !verifiedPromotions.has(app)
    ) {
      throw new Error(
        `Promotion of ${app} to 301 requires a verifiable QA promotion record in apps/gateway/redirect-apps/${app}.json`
      );
    }
  }
  config.vars.SUBDOMAIN_REDIRECT_APPS = apps.join(',');
  const rendered = active
    ? addRouting(config, {
        flag: 'SUBDOMAIN_REDIRECT_APPS',
        entries: Object.fromEntries(
          Object.entries(APEX_MIGRATION.legacyHosts).filter(
            ([app]) =>
              !WAVE_THREE_REDIRECT_APPS.includes(app) && !declared.includes(app)
          )
        ),
        prefix: 'APP',
        values: (app) => [app],
      })
    : config;
  const renderedApps = new Set(
    rendered.vars.SUBDOMAIN_REDIRECT_APPS.split(',').filter(Boolean)
  );
  for (const app of renderedApps) {
    const binding = legacyBindingName(app);
    const matches = rendered.services.filter(
      (entry) => entry.binding === binding
    );
    if (matches.length !== 1 || !matches[0]?.service?.trim())
      throw new Error(
        `Missing or ambiguous ${binding} legacy redirect binding`
      );
  }
  for (const [name, value] of Object.entries(rendered.vars)) {
    const app = assertCanonicalStatusKey(name, 'rendered redirect vars');
    if (app === null) continue;
    if (!renderedApps.has(app))
      throw new Error(`Stale ${name} for unlisted legacy redirect app ${app}`);
    if (!LEGACY_REDIRECT_STATUSES.has(value))
      throw new Error(
        `Invalid legacy redirect status for ${name}: ${JSON.stringify(value)}`
      );
  }
  return { rendered, verifiedPromotions };
}

/** Legacy Worker config after applying the same activation switch. */
export function readRedirectConfig(active = apexMigrationActive, options = {}) {
  return readRedirectConfigInternal(active, options).rendered;
}

const REDIRECT_APP_LABEL = /^[a-z](?:[a-z0-9]|-(?=[a-z0-9]))*$/u;

function redirectAppList(value, label = 'SUBDOMAIN_REDIRECT_APPS') {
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

function canonicalStatusKeyForApp(app) {
  return `${legacyKey(app)}_LEGACY_REDIRECT_STATUS`;
}

function assertCanonicalStatusKey(name, source) {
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

function assertAllStatusKeysCanonical(varsObj, source) {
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
function isPlainObject(value) {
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

/**
 * Render the exact legacy-redirect release config and validate that exact
 * rendered object against the live preimage pin before returning it.
 */
export function renderVerifiedRedirectConfig({
  active = apexMigrationActive,
  pinPath = REDIRECT_LIVE_PREIMAGE,
} = {}) {
  const pin = JSON.parse(readFileSync(pinPath, 'utf8'));
  const { rendered, verifiedPromotions } = readRedirectConfigInternal(active, {
    pinPath,
    livePin: pin,
  });
  const problems = redirectPreimageProblems(rendered, pin, {
    additions: pin.reviewedAdditions,
    verifiedPromotions,
  });
  if (problems.length > 0)
    throw new Error(
      `Redirect live preimage parity failed:\n${problems.join('\n')}`
    );
  return rendered;
}

function legacyKey(app) {
  return app.replace(/-/gu, '_').toUpperCase();
}

function legacyBindingName(app) {
  return `APP_${legacyKey(app)}`;
}

/** Render the Tasks redirect Worker without attaching any hostname. */
export function readTasksRedirectConfig(permanent = false) {
  const config = readRedirectConfig(false);
  const tasks = config.services.find((entry) => entry.binding === 'APP_TASKS');
  if (!tasks) throw new Error('Missing APP_TASKS legacy redirect binding');

  return {
    name: 'tuturuuu-tasks-legacy-redirect',
    main: config.main,
    compatibility_date: config.compatibility_date,
    compatibility_flags: config.compatibility_flags,
    workers_dev: false,
    preview_urls: false,
    limits: config.limits,
    observability: config.observability,
    vars: {
      SHARED_HOST: config.vars.SHARED_HOST,
      SUBDOMAIN_REDIRECT_APPS: 'tasks',
      TASKS_LEGACY_REDIRECT_STATUS: permanent ? '301' : '307',
    },
    services: [tasks],
  };
}

async function main(argv) {
  if (argv.includes('--render-tasks-redirect')) {
    const tasks = readTasksRedirectConfig(argv.includes('--permanent'));
    process.stdout.write(`${JSON.stringify(tasks, null, 2)}\n`);
    return;
  }
  if (argv.includes('--render-redirect')) {
    if (argv.includes('--no-preimage-check'))
      throw new Error(
        '--no-preimage-check is not allowed; --render-redirect always verifies against the live preimage pin'
      );
    const pinFlag = argv.indexOf('--preimage');
    const pinPath =
      pinFlag !== -1 && argv[pinFlag + 1]
        ? argv[pinFlag + 1]
        : REDIRECT_LIVE_PREIMAGE;
    const rendered = renderVerifiedRedirectConfig({
      active: apexMigrationActive,
      pinPath,
    });
    process.stdout.write(`${JSON.stringify(rendered, null, 2)}\n`);
    return;
  }
  const preimageIndex = argv.indexOf('--check-redirect-preimage');
  if (preimageIndex !== -1) {
    const candidatePath = argv[preimageIndex + 1];
    const pinPath =
      candidatePath && !candidatePath.startsWith('--')
        ? candidatePath
        : REDIRECT_LIVE_PREIMAGE;
    renderVerifiedRedirectConfig({ active: apexMigrationActive, pinPath });
    return;
  }
  const config = readCommittedConfig();
  const liveIndex = argv.indexOf('--live');
  const mountIndex = argv.indexOf('--verify-mount');
  if (mountIndex !== -1) {
    const receiptIndex = argv.indexOf('--receipt');
    const app = argv[mountIndex + 1]?.slice(1);
    if (
      liveIndex !== -1 ||
      receiptIndex === -1 ||
      !argv[receiptIndex + 1] ||
      argv[mountIndex + 1] !== `/${app}` ||
      !WEB_ACTIVATION_APPS.includes(app)
    ) {
      throw new Error(
        '--verify-mount needs /<app> and --receipt <signed.json>'
      );
    }
    const shaIndex = argv.indexOf('--source-sha');
    const sourceSha = argv[shaIndex + 1];
    if (shaIndex === -1 || !/^[a-f0-9]{40}$/u.test(sourceSha ?? '')) {
      throw new Error('--verify-mount needs --source-sha <published sha>');
    }
    const { verifyWebMountActivation, cloudflareMountRead } =
      await import('./ci/web-mount-serving.mjs');
    const { githubAncestry } = await import('./ci/web-mount-publication.mjs');
    await verifyWebMountActivation({
      app,
      config,
      receipt: JSON.parse(readFileSync(argv[receiptIndex + 1], 'utf8')),
      publicKey: process.env.VINEXT_MOUNT_ACCEPTANCE_PUBLIC_KEY,
      read: cloudflareMountRead(process.env.VINEXT_MOUNT_READ_TOKEN),
      sourceSha,
      isAncestor: githubAncestry(),
    });
    return;
  }
  if (liveIndex !== -1) {
    const file = argv[liveIndex + 1];
    if (!file) throw new Error('--live needs a captured version file');
    const version = JSON.parse(readFileSync(file, 'utf8'));
    const missing = missingLivePaths(config, version);
    if (missing.length)
      throw new Error(
        `Committed mounts are not live on the gateway: ${missing.join(', ')}`
      );
  }
  const registry = await import(REGISTRY);
  process.stdout.write(
    `${resolveActiveMounts(committedMountBases(config), registry).join(',')}\n`
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
