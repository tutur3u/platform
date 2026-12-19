import { stripVTControlCharacters } from 'node:util';
import { ObservabilityConfigError } from './wave1-native-emitted-observability.mjs';
import {
  ScriptObservabilityError,
  ScriptObservabilityPreflightError,
} from './wave1-native-script-settings.mjs';

const signals = new Set(['SIGINT', 'SIGTERM', 'SIGKILL']);
const launchErrors = new Set(['EACCES', 'ENOENT', 'ENOBUFS', 'ETIMEDOUT']);
const diagnosticLineLimit = 4096;
const tokenSeparator =
  '[\\s\\p{C}\\p{M}│┃|]*(?:\\[code:[ \t]{0,16}[0-9]{1,9}\\][\\s\\p{C}\\p{M}│┃|]*){0,64}';

const tokenCharacter = /[A-Za-z0-9_+/.=%-]/u;
function dropPartialToken(prefix, next) {
  if (next !== undefined && !tokenCharacter.test(next)) return prefix;
  let end = prefix.length;
  while (end > 0 && tokenCharacter.test(prefix[end - 1])) end--;
  return prefix.slice(0, end);
}
function clipDiagnosticLine(line, limit = diagnosticLineLimit) {
  return line.length > limit
    ? dropPartialToken(line.slice(0, limit), line[limit])
    : line;
}

function redactKnown(message, secrets) {
  let value = message;
  for (const secret of secrets) {
    if (typeof secret !== 'string' || !secret.length) continue;
    value = value.replaceAll(secret, '[REDACTED]');
    value = value.replaceAll(encodeURIComponent(secret), '[REDACTED]');
    const compact = secret.replace(/[\s\p{C}\p{M}]/gu, '');
    if (compact.length && compact.length <= 8192) {
      const pattern = [...compact]
        .map((char) => char.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'))
        .join(tokenSeparator);
      value = value.replace(new RegExp(pattern, 'gu'), '[REDACTED]');
    }
  }
  return value;
}

function redactFields(message) {
  const fields = /\b([a-z0-9_.-]+)[\\\]"'`)]*\s*[:=]\s*/giu;
  const credentialName =
    /auth|credentials?|pwd|signature|sig|token|key|secret|password/iu;
  let result = '',
    cursor = 0;
  for (let match = fields.exec(message); match; match = fields.exec(message)) {
    if (!credentialName.test(match[1])) continue;
    const start = fields.lastIndex;
    let end = start;
    const quote = message[start];
    if (quote === '"' || quote === "'") {
      end++;
      while (end < message.length) {
        if (message[end] === '\\') {
          end += 2;
          continue;
        }
        if (message[end++] === quote) break;
      }
      let continuation = end;
      while (
        /\s/u.test(message[continuation] ?? '') &&
        continuation < message.length
      )
        continuation++;
      if (message[continuation] === ';') {
        end = continuation;
        while (end < message.length && !',}]'.includes(message[end])) end++;
      }
    } else {
      while (end < message.length && !',}]'.includes(message[end])) end++;
    }
    result += `${message.slice(cursor, start)}[REDACTED]`;
    cursor = end;
    fields.lastIndex = end;
  }
  return result + message.slice(cursor);
}

function sanitize(message, secrets) {
  // Scrub the entire raw value before truncation, including tokens crossing line boundaries.
  const raw = redactKnown(message, secrets);
  const normalized = stripVTControlCharacters(raw).replace(
    /[\p{Cc}\p{Cf}]/gu,
    (char) => (char === '\n' || char === '\r' ? char : ' ')
  );
  const scrubbed = redactKnown(normalized, secrets);
  let value = clipDiagnosticLine(scrubbed.split(/\r?\n/u, 1)[0])
    .replace(/\s+/gu, ' ')
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s/]*@[^\s]*/giu, '[REDACTED URL]')
    .replace(/([?&][^=\s&#?]+)=([^#\s&]*)/gu, '$1=[REDACTED]')
    .replace(/\b(?:Bearer|Basic)\s+[^\s,]+/giu, '[REDACTED AUTH]');
  value = redactFields(value);
  return value
    .replace(/[A-Za-z0-9_+/.=%-]{24,}/gu, '[REDACTED]')
    .replace(/#{2,}\[/gu, '#[')
    .replace(/:{2,}/gu, ': :')
    .slice(0, 300);
}

/** Keep bounded, sanitized diagnostics; never retain child output or causes. */
export class NativeUploadError extends Error {
  constructor(error, secrets = [], { dryRun = false } = {}) {
    super(
      'Native publication outcome is uncertain; inspect the matching version and retained receipt before any retry'
    );
    const captureLimit = 1024 * 1024;
    const rawStderr = Buffer.isBuffer(error?.stderr)
      ? error.stderr.length >= captureLimit
        ? dropPartialToken(
            error.stderr.subarray(0, captureLimit).toString('utf8'),
            error.stderr.length > captureLimit
              ? String.fromCharCode(error.stderr[captureLimit])
              : undefined
          )
        : error.stderr.toString('utf8')
      : typeof error?.stderr === 'string'
        ? error.stderr.length === captureLimit
          ? dropPartialToken(error.stderr, undefined)
          : clipDiagnosticLine(error.stderr, captureLimit)
        : '';
    // Known values must be removed before line splitting or Unicode/space normalization.
    const stderr = redactKnown(
      stripVTControlCharacters(redactKnown(rawStderr, secrets)),
      secrets
    );
    const codes = new Set();
    // Bound each line before any diagnostic matching regex. The full raw known-token
    // pass above remains necessary for credentials split across lines or controls.
    const lines = stderr
      .split(/\r?\n/u)
      .map((line) => clipDiagnosticLine(line));
    let cfErrors = [];
    for (const rawLine of lines) {
      if (!rawLine.includes('[code:')) continue;
      const line = stripVTControlCharacters(rawLine);
      for (const match of line.matchAll(/\[code:\s*([0-9]{1,9})\]/gu))
        codes.add(Number(match[1]));
      if (cfErrors.length >= 8) continue;
      const marker = line.lastIndexOf('[code:');
      const suffix = /^\[code:\s*([0-9]{1,9})\]\s*$/u.exec(line.slice(marker));
      const message = line.slice(0, marker).trim();
      if (suffix && message)
        cfErrors.push({
          code: Number(suffix[1]),
          message: sanitize(message, secrets),
        });
    }
    if (!cfErrors.length) {
      try {
        const body = JSON.parse(stderr);
        if (Array.isArray(body.errors))
          cfErrors = body.errors
            .filter(
              (entry) =>
                Number.isSafeInteger(entry?.code) &&
                entry.code >= 0 &&
                entry.code <= 999999999 &&
                typeof entry.message === 'string'
            )
            .slice(0, 8)
            .map((entry) => ({
              code: entry.code,
              message: sanitize(entry.message, secrets),
            }));
      } catch {
        // Only provider pairs or the one explicit ERROR headline are retained.
      }
    }
    for (const entry of cfErrors) codes.add(entry.code);
    const providerHeadline = lines.find((line) => line.includes('[ERROR]'));
    const headline =
      providerHeadline?.slice(providerHeadline.indexOf('[ERROR]')) ??
      (dryRun
        ? (lines.find((line) => /^\s*error:/iu.test(line))?.trim() ??
          (launchErrors.has(error?.code)
            ? `cf subprocess error: ${error.code}`
            : 'cf subprocess returned no recognized error message'))
        : undefined);
    this.uploadFailure = Object.freeze({
      exitCode:
        Number.isInteger(error?.status) &&
        error.status >= 0 &&
        error.status <= 255
          ? error.status
          : null,
      signal: signals.has(error?.signal) ? error.signal : null,
      cfCode: codes.size === 1 ? [...codes][0] : null,
      ...(cfErrors.length
        ? { cfErrors }
        : headline
          ? { headline: sanitize(headline, secrets) }
          : {}),
    });
  }
}

const ALLOWED_OBSERVED_URL =
  /^https:\/\/(?:[a-z0-9-]+\.tuturuuu\.com|tuturuuu\.com\/[a-z0-9-]+)\/api\/build-info$/u;
const ALLOWED_OBSERVED_VALUE =
  /^(?:[a-f0-9]{40}|error:timeout|error:request-failed|status:[1-5]\d{2}|missing-commit|wrong-app|invalid-commit)$/u;
const ALLOWED_ROLLBACK_STATES = new Set([
  'restored',
  'refused',
  'failed',
  'concurrent-change',
  'none',
]);
const ALLOWED_PHASES = new Set([
  'preflight',
  'upload',
  'module-compare',
  'stage',
  'smoke',
  'switch',
  'health',
]);

export const PUBLICATION_FAILURE_REASONS = Object.freeze({
  HEALTH_PROPAGATION_TIMEOUT: 'health-propagation-timeout',
  HEALTH_UNEXPECTED_SHA: 'health-unexpected-sha',
  HEALTH_PROBE_FAILED: 'health-probe-failed',
  HEALTH_ROLLBACK_FAILED: 'health-rollback-failed',
  HEALTH_ROLLBACK_REFUSED: 'health-rollback-refused',
  HEALTH_CONCURRENT_CHANGE: 'health-concurrent-change',
  SMOKE_FAILED: 'smoke-failed',
  STAGE_FAILED: 'stage-failed',
  SWITCH_FAILED: 'switch-failed',
  UPLOAD_REFUSED: 'upload-refused',
  MODULE_MISMATCH: 'module-mismatch',
  MODULE_COMPARE_FAILED: 'module-compare-failed',
});

const KNOWN_REASONS = new Set(Object.values(PUBLICATION_FAILURE_REASONS));

/** Keep only allowlisted public build-info URLs and sanitized observation values. */
export function sanitizeObservedEndpoints(observed) {
  if (!observed || typeof observed !== 'object' || Array.isArray(observed))
    return undefined;
  const entries = [];
  for (const [url, value] of Object.entries(observed)) {
    if (!ALLOWED_OBSERVED_URL.test(url)) continue;
    const normalized =
      typeof value === 'string' && ALLOWED_OBSERVED_VALUE.test(value)
        ? value
        : 'invalid-commit';
    entries.push([url, normalized]);
    if (entries.length >= 8) break;
  }
  return entries.length
    ? Object.freeze(Object.fromEntries(entries))
    : undefined;
}

function sanitizePublicationMessage(message) {
  const raw =
    typeof message === 'string' ? message : 'Production publication failed';
  const normalized = stripVTControlCharacters(raw)
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s/]*@[^\s]*/giu, '[REDACTED URL]')
    .replace(/([?&][^=\s&#?]+)=([^#\s&]*)/gu, '$1=[REDACTED]')
    .replace(/\b(?:Bearer|Basic)\s+[^\s,]+/giu, '[REDACTED AUTH]');
  return redactFields(normalized).slice(0, 500);
}

/**
 * Classified failure for staged smoke, module compare, deployment switch,
 * and health gate outcomes. Carries only allowlisted enums, attempt counts,
 * commit SHAs, and public build-info endpoint URLs so logs never leak secrets.
 */
export class ProductionPublicationError extends Error {
  constructor(
    message,
    { reason, phase, attempts, expected, observed, rollbackState, healthReason }
  ) {
    const safeReason = KNOWN_REASONS.has(reason)
      ? reason
      : PUBLICATION_FAILURE_REASONS.UPLOAD_REFUSED;
    const safeObserved = sanitizeObservedEndpoints(observed);
    const safeAttempts =
      Number.isSafeInteger(attempts) && attempts >= 0 ? attempts : undefined;
    const safeExpected =
      typeof expected === 'string' && /^[a-f0-9]{40}$/u.test(expected)
        ? expected
        : undefined;
    const safeRollback = ALLOWED_ROLLBACK_STATES.has(rollbackState)
      ? rollbackState
      : undefined;
    const safeHealthReason = KNOWN_REASONS.has(healthReason)
      ? healthReason
      : undefined;
    const safePhase = ALLOWED_PHASES.has(phase) ? phase : undefined;
    const suffixParts = [`uploadFailure=${safeReason}`];
    if (safeAttempts !== undefined)
      suffixParts.push(`attempts=${safeAttempts}`);
    if (safeObserved)
      suffixParts.push(`observed=${JSON.stringify(safeObserved)}`);
    const suffix = suffixParts.join(' ');
    const safeMessage = sanitizePublicationMessage(message);
    const fullMessage = safeMessage.includes(`uploadFailure=${safeReason}`)
      ? safeMessage
      : `${safeMessage}; ${suffix}`;
    super(fullMessage);
    this.name = 'ProductionPublicationError';
    this.uploadFailure = Object.freeze({
      reason: safeReason,
      ...(safePhase ? { phase: safePhase } : {}),
      ...(safeHealthReason && safeHealthReason !== safeReason
        ? { healthReason: safeHealthReason }
        : {}),
      ...(safeAttempts !== undefined ? { attempts: safeAttempts } : {}),
      ...(safeExpected ? { expected: safeExpected } : {}),
      ...(safeObserved ? { observed: safeObserved } : {}),
      ...(safeRollback ? { rollbackState: safeRollback } : {}),
    });
  }
}

function formatClassifiedFailure(failure) {
  const details = [];
  if (failure.healthReason)
    details.push(`healthReason=${failure.healthReason}`);
  if (failure.attempts !== undefined)
    details.push(`attempts=${failure.attempts}`);
  if (failure.expected) details.push(`expected=${failure.expected}`);
  if (failure.observed)
    details.push(`observed=${JSON.stringify(failure.observed)}`);
  if (failure.rollbackState) details.push(`rollback=${failure.rollbackState}`);
  return details.length
    ? `uploadFailure=${failure.reason} (${details.join(', ')})`
    : `uploadFailure=${failure.reason}`;
}

/**
 * Name the refusing check only when it is one of the script's own authored
 * assertion messages. A generated assertion message can quote provider
 * values, so it is never printed.
 */
function authoredRefusal(error) {
  if (
    error?.code !== 'ERR_ASSERTION' ||
    error.generatedMessage !== false ||
    typeof error.message !== 'string'
  )
    return undefined;
  const line = stripVTControlCharacters(error.message).split(/\r?\n/u)[0];
  // The observation failure carries a redacted request path; keep only its
  // static prefix and HTTP status.
  const observation =
    /^Required control-plane observation failed \((\d{3})\)/u.exec(line);
  if (observation)
    return `Required control-plane observation failed (${observation[1]})`;
  // No slash or at sign, so no host, path, URL or address survives.
  return /^[\w .,:;'()=<>+-]{1,200}$/u.test(line) ? line : undefined;
}

export function productionFailureMessage(error) {
  // Settings errors carry only scalar settings and the Worker name, never a
  // provider body or path. A post-activation incident is not an uncertain
  // upload, and a preflight settings refusal wrote nothing.
  if (
    error instanceof ScriptObservabilityError ||
    error instanceof ScriptObservabilityPreflightError ||
    error instanceof ObservabilityConfigError
  )
    return error.message;
  const message =
    'Production upload refused or uncertain; inspect the retained receipt and provider versions before another attempt';
  if (error instanceof NativeUploadError)
    return `${message}; uploadFailure=${JSON.stringify(error.uploadFailure)}`;
  if (error instanceof ProductionPublicationError)
    return `${message}; ${formatClassifiedFailure(error.uploadFailure)}`;
  if (error?.name === 'UploadLimitsError')
    return `${message}; uploadFailure=${PUBLICATION_FAILURE_REASONS.UPLOAD_REFUSED}`;
  const refusal = authoredRefusal(error);
  return refusal
    ? `${message}; uploadFailure=${PUBLICATION_FAILURE_REASONS.UPLOAD_REFUSED}; refusal=${JSON.stringify(refusal)}`
    : message;
}
