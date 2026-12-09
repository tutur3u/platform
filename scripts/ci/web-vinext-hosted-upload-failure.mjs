// Recorded, enum-only description of a failed Worker version upload command.
//
// The upload subprocess can fail before or after Cloudflare commits a version.
// Its stderr can quote request URLs, headers, tokens, account ids and e-mail
// addresses, so NO stderr text is ever copied: the stderr string is only
// matched against fixed patterns and the receipt gets the constant that the
// pattern maps to. Every field below is rebuilt from an allowlist, so a value
// that is not an integer in range, a known signal, a boolean, a member of the
// category enum, a known Cloudflare code or a known spawn errno class cannot
// reach the receipt or the log. stdout and the environment are never read.

export const UPLOAD_FAILURE_CATEGORIES = Object.freeze([
  'auth',
  'rate_limit',
  'size_limit',
  'startup_error',
  'binding_error',
  'network',
  'validation',
  'unclassified',
]);

const CATEGORY_SET = new Set(UPLOAD_FAILURE_CATEGORIES);

// Cloudflare Workers API error numbers
// (developers.cloudflare.com/workers/observability/errors/#error-codes,
// plus the account-level authentication and rate-limit codes). A number that
// is not listed here is never recorded, whatever the digits are.
export const CLOUDFLARE_CODE_CATEGORIES = new Map([
  [9103, 'auth'],
  [9106, 'auth'],
  [9109, 'auth'],
  [10000, 'auth'],
  [10001, 'auth'],
  [10015, 'auth'],
  [971, 'rate_limit'],
  [10027, 'size_limit'],
  [10037, 'size_limit'],
  [10054, 'size_limit'],
  [10055, 'size_limit'],
  [10021, 'startup_error'],
  [10052, 'binding_error'],
  [10056, 'binding_error'],
  [10057, 'binding_error'],
  [10006, 'validation'],
  [10016, 'validation'],
  [10026, 'validation'],
  [10068, 'validation'],
  [10069, 'validation'],
]);

// First match wins. Markers are known uploader and Cloudflare phrasings; the
// recorded value is the category constant, never the matched text.
const STDERR_MARKERS = [
  ['rate_limit', /rate[ -]?limit|too many requests/iu],
  [
    'auth',
    /unable to authenticate|authentication error|invalid (?:api )?token|invalid access token|not authorized|unauthorized|forbidden/iu,
  ],
  [
    'size_limit',
    /exceeded the (?:worker )?size limit|payload too large|script (?:is )?too large|size limits?/iu,
  ],
  [
    'startup_error',
    /script startup exceeded|startup (?:time|cpu)|startup validation|top-level (?:scope|code)/iu,
  ],
  ['binding_error', /\bbinding\b|\binherit\b/iu],
  [
    'validation',
    /validation error|could not parse|invalid (?:worker )?name|unsupported event handlers?|no registered event handlers?/iu,
  ],
  [
    'network',
    /ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|EPIPE|socket hang up|fetch failed|network (?:error|request)/iu,
  ],
];

const SIGNALS = new Set([
  'SIGABRT',
  'SIGALRM',
  'SIGBUS',
  'SIGFPE',
  'SIGHUP',
  'SIGILL',
  'SIGINT',
  'SIGKILL',
  'SIGPIPE',
  'SIGQUIT',
  'SIGSEGV',
  'SIGTERM',
  'SIGTRAP',
  'SIGUSR1',
  'SIGSYS',
  'SIGXCPU',
]);

// Node error codes for a child that could not be spawned or whose output
// overflowed. Any other string code is recorded as `other`; a numeric exit
// code or a missing code records no errno. The code text is never copied.
export const SPAWN_ERRNOS = Object.freeze([
  'ENOENT',
  'EAGAIN',
  'ENOMEM',
  'EMFILE',
  'ENFILE',
  'E2BIG',
  'EACCES',
  'ERR_CHILD_PROCESS_STDIO_MAXBUFFER',
]);
const OTHER_ERRNO = 'other';
const ERRNO_SET = new Set([...SPAWN_ERRNOS, OTHER_ERRNO]);

/** The allowlisted errno class of an `execFile` rejection code, or null. */
export function spawnErrno(code) {
  if (typeof code !== 'string') return null;
  return SPAWN_ERRNOS.includes(code) ? code : OTHER_ERRNO;
}

// Bounds the work done on hostile output; later text cannot change the result.
const STDERR_SCAN_BYTES = 256 * 1024;
const MAX_CODES = 3;
const MAX_EXIT_CODE = 255;
// Node reports a stdio overflow as a killed child; it is not a timeout.
const MAXBUFFER = 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';

/** Cloudflare numbers found as `[10021]` or `[code: 10021]`, known ones only. */
export function cloudflareCodes(stderr) {
  const codes = [];
  for (const match of stderr.matchAll(/\[(?:code:\s*)?(\d+)\]/giu)) {
    if (!/^\d{4,5}$/u.test(match[1])) continue;
    const code = Number(match[1]);
    if (CLOUDFLARE_CODE_CATEGORIES.has(code) && !codes.includes(code))
      codes.push(code);
    if (codes.length >= MAX_CODES) break;
  }
  return codes;
}

/** An enum member for a stderr string; text is matched, never copied. */
export function classifyUploadStderr(stderr) {
  const text = typeof stderr === 'string' ? stderr : '';
  const scan =
    text.length > STDERR_SCAN_BYTES ? text.slice(0, STDERR_SCAN_BYTES) : text;
  for (const code of cloudflareCodes(scan)) {
    const category = CLOUDFLARE_CODE_CATEGORIES.get(code);
    if (CATEGORY_SET.has(category)) return category;
  }
  for (const [category, marker] of STDERR_MARKERS) {
    if (marker.test(scan)) return category;
  }
  return 'unclassified';
}

/**
 * Rebuilds a failure record from allowlisted fields only. Anything else on the
 * input (stderr text, stdout, messages, extra keys) is dropped. Returns null
 * when the input is not an object.
 */
export function sealUploadFailure(value) {
  if (!value || typeof value !== 'object') return null;
  const exitCode =
    Number.isInteger(value.exitCode) &&
    value.exitCode >= 0 &&
    value.exitCode <= MAX_EXIT_CODE
      ? value.exitCode
      : null;
  const signal = SIGNALS.has(value.signal) ? value.signal : null;
  const category = CATEGORY_SET.has(value.category)
    ? value.category
    : 'unclassified';
  const codes = Array.isArray(value.cloudflareCodes)
    ? [
        ...new Set(
          value.cloudflareCodes.filter(
            (code) =>
              Number.isInteger(code) && CLOUDFLARE_CODE_CATEGORIES.has(code)
          )
        ),
      ]
        .sort((a, b) => a - b)
        .slice(0, MAX_CODES)
    : [];
  return {
    exitCode,
    signal,
    timedOut: value.timedOut === true,
    category,
    cloudflareCodes: codes,
    errno: ERRNO_SET.has(value.errno) ? value.errno : null,
  };
}

/**
 * The record for a rejected `execFile` promise; reads only code, signal,
 * killed and stderr. A numeric code is the exit code; a string code is a spawn
 * or stdio error and is kept only as its allowlisted errno class.
 */
export function describeUploadFailure(error) {
  const code = error?.code;
  return sealUploadFailure({
    exitCode: code,
    signal: error?.signal,
    timedOut:
      error?.killed === true &&
      error?.signal === 'SIGTERM' &&
      code !== MAXBUFFER,
    category: classifyUploadStderr(error?.stderr),
    cloudflareCodes: cloudflareCodes(
      typeof error?.stderr === 'string'
        ? error.stderr.slice(0, STDERR_SCAN_BYTES)
        : ''
    ),
    errno: spawnErrno(code),
  });
}

/** One log line made only of the sealed receipt fields. */
export function formatUploadFailureLog(family, failure) {
  const safe = sealUploadFailure(failure);
  if (!safe) return null;
  const name = /^[a-z][a-z0-9-]{0,31}$/u.test(String(family))
    ? family
    : 'family';
  return [
    `Vinext upload failure family=${name}`,
    `exit=${safe.exitCode ?? 'none'}`,
    `signal=${safe.signal ?? 'none'}`,
    `timedOut=${safe.timedOut}`,
    `category=${safe.category}`,
    `cloudflareCodes=${safe.cloudflareCodes.join(',') || 'none'}`,
    `errno=${safe.errno ?? 'none'}`,
  ].join(' ');
}

/**
 * Runs `action(args)` (the lost-upload reconcile) for a failed upload command.
 * When it throws, the sealed failure record is attached to that same error, which is
 * rethrown unchanged otherwise, so the failure check mapping is unaffected.
 */
export async function withUploadFailure(uploadError, action, args) {
  const uploadFailure = describeUploadFailure(uploadError);
  try {
    return await action(args);
  } catch (error) {
    if (error && typeof error === 'object') {
      error.uploadFailure = uploadFailure;
    }
    throw error;
  }
}

/** Writes the sealed record onto the family evidence and logs its one line. */
export function recordUploadFailure(state, error) {
  // Enum fields only: exit code, signal, timeout, category, known codes and
  // the spawn errno class.
  const uploadFailure = sealUploadFailure(error?.uploadFailure);
  if (!uploadFailure) return;
  state.evidence.uploadFailure = uploadFailure;
  console.error(formatUploadFailureLog(state.target.family, uploadFailure));
}
