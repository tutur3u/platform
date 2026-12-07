import { readFileSync } from 'node:fs';

// Pure checks for the Research cutover readback (research-cutover-readback.mjs).
// Each check takes a recorded response and returns a list of problems; an
// empty list passes. Nothing here touches the network, so the expectations are
// testable against fixtures and the operator script stays a thin fetch loop.

export const RESEARCH_ORIGIN = 'https://tuturuuu.com';
export const RESEARCH_BASE = '/research';
export const LAST_WORKSPACE_COOKIE = 'research_last_ws';
export const LAST_WORKSPACE_MAX_AGE = 60 * 60 * 24 * 180;
export const TRUSTED_TYPES_DIRECTIVES = [
  "require-trusted-types-for 'script'",
  'trusted-types default',
];

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const SCRIPT_TYPES = new Set([
  '',
  'module',
  'text/javascript',
  'application/javascript',
  'speculationrules',
]);

const directives = (policy) =>
  (policy ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean);

const attribute = (tag, name) =>
  new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'iu')
    .exec(tag)
    ?.slice(2)
    .find((value) => value !== undefined);

/** The nonce the document's CSP grants scripts, or null. */
export function cspNonce(policy) {
  const scriptSrc = directives(policy).find((d) => d.startsWith('script-src'));
  return /'nonce-([A-Za-z0-9+/=_-]+)'/u.exec(scriptSrc ?? '')?.[1] ?? null;
}

/**
 * The document's script policy: a per-response nonce with strict-dynamic and
 * no unsafe keywords, every executable script stamped with that nonce, the
 * Trusted Types directives in the enforced or report-only policy, and
 * noindex in both the X-Robots-Tag header and the robots meta.
 */
export function checkDocument(
  { status, headers, html },
  { trustedTypes = 'report-only' } = {}
) {
  const problems = [];
  if (status !== 200) problems.push(`document status ${status}, expected 200`);
  if (!/^text\/html\b/iu.test(headers['content-type'] ?? ''))
    problems.push('document is not text/html');
  const csp = headers['content-security-policy'];
  const nonce = cspNonce(csp);
  if (!nonce) problems.push('CSP has no script nonce');
  const scriptSrc = directives(csp).find((d) => d.startsWith('script-src'));
  if (!scriptSrc?.includes("'strict-dynamic'"))
    problems.push("CSP script-src lacks 'strict-dynamic'");
  if (/'unsafe-(inline|eval|hashes)'/u.test(csp ?? ''))
    problems.push('CSP allows an unsafe script keyword');
  for (const required of [
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ])
    if (!directives(csp).includes(required))
      problems.push(`CSP lacks ${required}`);

  const trusted =
    trustedTypes === 'enforce'
      ? csp
      : headers['content-security-policy-report-only'];
  const label = trustedTypes === 'enforce' ? 'CSP' : 'CSP-Report-Only';
  for (const required of TRUSTED_TYPES_DIRECTIVES)
    if (!directives(trusted).includes(required))
      problems.push(`${label} lacks ${required}`);
  if (!directives(trusted).some((d) => d.startsWith('report-uri /research/')))
    problems.push(`${label} does not report to the Research mount`);

  const scripts = [...(html ?? '').matchAll(/<script\b[^>]*>/giu)].map(
    ([tag]) => tag
  );
  let stamped = 0;
  for (const tag of scripts) {
    const type = (attribute(tag, 'type') ?? '').toLowerCase();
    if (!SCRIPT_TYPES.has(type)) continue;
    const scriptNonce = attribute(tag, 'nonce');
    if (scriptNonce !== nonce)
      problems.push(`script without the response nonce: ${tag.slice(0, 80)}`);
    else stamped += 1;
  }
  if (!stamped) problems.push('no script carries the response nonce');
  if (!/\btrustedTypes\b/u.test(html ?? ''))
    problems.push('document has no Trusted Types policy script');

  if (!/\bnoindex\b/iu.test(headers['x-robots-tag'] ?? ''))
    problems.push('X-Robots-Tag is not noindex');
  const robotsMeta = [...(html ?? '').matchAll(/<meta\b[^>]*>/giu)]
    .map(([tag]) => tag)
    .find((tag) => attribute(tag, 'name')?.toLowerCase() === 'robots');
  if (!/\bnoindex\b/iu.test(attribute(robotsMeta ?? '', 'content') ?? ''))
    problems.push('robots meta is not noindex');
  return { nonce, scripts: stamped, problems };
}

/** Each document fetch must get its own nonce. */
export function checkNonceRotation(nonces) {
  const seen = nonces.filter(Boolean);
  if (seen.length < 2) return ['fewer than two nonces to compare'];
  return new Set(seen).size === seen.length
    ? []
    : ['CSP nonce repeated across responses'];
}

/** Parses one Set-Cookie header into its name, value and attributes. */
export function parseSetCookie(header) {
  const [pair, ...parts] = header.split(';').map((part) => part.trim());
  const split = pair.indexOf('=');
  const attributes = {};
  for (const part of parts) {
    const at = part.indexOf('=');
    const key = (at < 0 ? part : part.slice(0, at)).toLowerCase();
    attributes[key] = at < 0 ? true : part.slice(at + 1);
  }
  return {
    name: pair.slice(0, split),
    value: pair.slice(split + 1),
    attributes,
  };
}

/**
 * `research_last_ws` exactly as Research writes it: one host-only cookie,
 * uuid-shaped, Path=/research, HttpOnly, Secure, SameSite=Lax, 180 days.
 */
export function checkLastWorkspaceCookie(setCookies) {
  const cookies = setCookies
    .map(parseSetCookie)
    .filter(({ name }) => name === LAST_WORKSPACE_COOKIE);
  if (cookies.length !== 1)
    return [
      `expected one ${LAST_WORKSPACE_COOKIE} cookie, got ${cookies.length}`,
    ];
  const [{ value, attributes }] = cookies;
  const problems = [];
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(value))
    problems.push('cookie value is not a workspace id');
  const expected = {
    path: RESEARCH_BASE,
    httponly: true,
    secure: true,
    samesite: 'lax',
    'max-age': String(LAST_WORKSPACE_MAX_AGE),
  };
  for (const [key, want] of Object.entries(expected)) {
    const got = attributes[key];
    const same =
      typeof want === 'string'
        ? String(got ?? '').toLowerCase() === want.toLowerCase()
        : got === want;
    if (!same) problems.push(`cookie ${key} is ${got ?? 'missing'}`);
  }
  for (const key of Object.keys(attributes))
    if (!Object.hasOwn(expected, key) && key !== 'expires')
      problems.push(`cookie has unexpected attribute ${key}`);
  return problems;
}

/** A denied caller gets the same not-found as an unknown path, no cookie. */
export function checkNotFound({ status, setCookies = [] }) {
  const problems = [];
  if (status !== 404) problems.push(`status ${status}, expected 404`);
  if (setCookies.some((c) => parseSetCookie(c).name === LAST_WORKSPACE_COOKIE))
    problems.push(`denied response sets ${LAST_WORKSPACE_COOKIE}`);
  return problems;
}

/**
 * Signed-out callers go only to central sign-in, which returns through
 * Web's verify-token to `expectedNext`, a path inside the Research mount.
 */
export function checkSignInRedirect({ status, location }, expectedNext) {
  if (!REDIRECT_STATUSES.has(status))
    return [`status ${status}, not a redirect`];
  let login;
  try {
    login = new URL(location);
  } catch {
    return [`unparsable Location ${location}`];
  }
  const problems = [];
  if (login.origin !== RESEARCH_ORIGIN || login.pathname !== '/login')
    problems.push(`sign-in goes to ${login.origin}${login.pathname}`);
  if ([...login.searchParams.keys()].join() !== 'returnUrl')
    problems.push('sign-in carries parameters other than returnUrl');
  let verify;
  try {
    verify = new URL(login.searchParams.get('returnUrl') ?? '');
  } catch {
    return [...problems, 'returnUrl is not an absolute URL'];
  }
  if (verify.origin !== RESEARCH_ORIGIN || verify.pathname !== '/verify-token')
    problems.push(`returnUrl goes to ${verify.origin}${verify.pathname}`);
  const next = verify.searchParams.get('nextUrl') ?? '';
  if (next !== expectedNext)
    problems.push(`nextUrl is ${next}, expected ${expectedNext}`);
  if (
    !(next === RESEARCH_BASE || next.startsWith(`${RESEARCH_BASE}/`)) ||
    next.startsWith('//')
  )
    problems.push(`nextUrl ${next} leaves the Research mount`);
  return problems;
}

/** A redirect to exactly `expected` with exactly `expectedStatus`. */
export function checkExactRedirect(
  { status, location },
  expected,
  expectedStatus = 308
) {
  const problems = [];
  if (status !== expectedStatus)
    problems.push(`status ${status}, expected ${expectedStatus}`);
  if (location !== expected)
    problems.push(`Location ${location}, expected ${expected}`);
  return problems;
}

/**
 * research.tuturuuu.com paths and their exact 308 targets: the bare host
 * goes to the mount, and every other path keeps its locale segment and its
 * query byte for byte. The fragment never reaches the server; the browser
 * keeps it on the target.
 */
export const LEGACY_HOST_CASES = [
  ['/', `${RESEARCH_ORIGIN}${RESEARCH_BASE}`],
  ['/en/x?y=1', `${RESEARCH_ORIGIN}${RESEARCH_BASE}/en/x?y=1`],
  [
    '/en/labs/project/review?x=1&next=%2Fa%20b',
    `${RESEARCH_ORIGIN}${RESEARCH_BASE}/en/labs/project/review?x=1&next=%2Fa%20b`,
  ],
  [
    '/vi/labs/project/explore?q=a+b&q=c',
    `${RESEARCH_ORIGIN}${RESEARCH_BASE}/vi/labs/project/explore?q=a+b&q=c`,
  ],
];

/** Paths on the canonical host that must not move to Research. */
export const UNRELATED_HOST_PATHS = ['/', '/en', '/vi/x?y=1'];

/** An answer from another host or path that does not redirect into Research. */
export function checkNotResearchRedirect({ status, location }) {
  if (!REDIRECT_STATUSES.has(status) || !location) return [];
  const target = new URL(location, RESEARCH_ORIGIN);
  return target.origin === RESEARCH_ORIGIN &&
    (target.pathname === RESEARCH_BASE ||
      target.pathname.startsWith(`${RESEARCH_BASE}/`))
    ? [`redirects into Research: ${location}`]
    : [];
}

/** A staff landing moves to the same-origin locale and workspace path. */
export function checkLandingRedirect({ status, location }) {
  if (!REDIRECT_STATUSES.has(status))
    return [`status ${status}, not a redirect`];
  const target = new URL(location, RESEARCH_ORIGIN);
  return target.origin === RESEARCH_ORIGIN &&
    /^\/research\/(en|vi)\/[^/]+$/u.test(target.pathname)
    ? []
    : [`landing goes to ${location}`];
}

/**
 * The Worker's binding inventory (Security Desk SR-4): ASSETS and
 * TUTURUUU_NOINDEX from the emitted config, and the provisioned secrets the
 * sign-in path reads. Names and types only; values never leave the provider.
 */
export const RESEARCH_WORKER_BINDINGS = Object.freeze(
  JSON.parse(
    readFileSync(new URL('./research-worker-bindings.json', import.meta.url))
  ).bindings.map((binding) => Object.freeze(binding))
);

/**
 * The Worker's bindings: exactly the SR-4 inventory, plus the Trusted Types
 * switch when it is enforced and any separately acknowledged extra
 * (`NAME:type`). Emitted bindings are always required. Provisioned secrets
 * are required when `provisioned` is `required` (the live readback); before
 * provisioning (`optional`, the dormancy readback) each may be absent but
 * never of another type. Stamped bindings (CF_VERSION_METADATA, added by the
 * serving-worker build stamp, never in the sealed emitted config) follow
 * `stamped`: `required` after serving-worker republication (the live
 * readback), `optional` for a hand publication of the sealed artifact.
 * Accepts the versions API envelope or its result.
 */
export function checkWorkerBindings(
  version,
  {
    trustedTypes = 'report-only',
    allowed = [],
    provisioned = 'required',
    stamped = 'required',
  } = {}
) {
  const result = version?.result ?? version;
  const bindings = result?.resources?.bindings ?? result?.bindings;
  if (!Array.isArray(bindings)) return ['version has no bindings list'];
  const expected = new Map(
    RESEARCH_WORKER_BINDINGS.map(({ name, type, text, source }) => [
      name,
      {
        type,
        text,
        required:
          source === 'emitted' ||
          (source === 'provisioned' && provisioned === 'required') ||
          (source === 'stamped' && stamped === 'required'),
      },
    ])
  );
  if (trustedTypes === 'enforce')
    expected.set('TTR_TRUSTED_TYPES_RESEARCH', {
      type: 'plain_text',
      text: 'enforce',
      required: true,
    });
  for (const entry of allowed) {
    const [name, type] = entry.split(':');
    expected.set(name, { type, required: true });
  }
  const problems = [];
  const names = new Set();
  for (const binding of bindings) {
    names.add(binding.name);
    const want = expected.get(binding.name);
    if (!want) {
      problems.push(`unexpected binding ${binding.name} (${binding.type})`);
      continue;
    }
    if (binding.type !== want.type)
      problems.push(
        `${binding.name} is ${binding.type}, expected ${want.type}`
      );
    if (want.text !== undefined && binding.text !== want.text)
      problems.push(`${binding.name} is not ${want.text}`);
  }
  for (const [name, { required }] of expected)
    if (required && !names.has(name)) problems.push(`missing binding ${name}`);
  return problems;
}

/** The public build identity names Research at the expected commit. */
export function checkBuildInfo({ status, json }, sha) {
  const problems = [];
  if (status !== 200) problems.push(`build-info status ${status}`);
  if (json?.appName !== 'research')
    problems.push(`build-info app is ${json?.appName}`);
  if (json?.commitHash !== sha)
    problems.push(`build-info commit is ${json?.commitHash}, expected ${sha}`);
  return problems;
}
