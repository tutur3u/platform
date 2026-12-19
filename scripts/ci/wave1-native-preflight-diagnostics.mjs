import {
  CompareHttpError,
  CompareResponseError,
} from './github-compare-summary.mjs';
import { appendFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  ownerBaselineOutcome,
  PublicationHistoryBaselineError,
} from './wave1-native-history-baseline.mjs';
import {
  noPriorPublicationHistory,
  PublicationHistoryBudgetError,
} from './wave1-native-history-outcomes.mjs';
import { ScriptObservabilityPreflightError } from './wave1-native-script-settings.mjs';
import { NativeUploadError } from './wave1-native-upload-error.mjs';

const step = 'Read-only production preflight';
const exitCode = 1;
const workflowNames = new Set([
  'wave1-native-production.yaml',
  'vercel-production.yaml',
]);
const workerReads = new Map([
  ['deployments', 'Cloudflare Workers deployment inventory'],
  ['versions', 'Cloudflare Workers version inventory'],
  ['secrets', 'Cloudflare Workers secret names'],
  ['subdomain', 'Cloudflare Workers subdomain settings'],
]);
const sourceFiles = new Set([
  'github-compare-summary.mjs',
  'production-serving-topology.ts',
  'wave1-cf-output.mjs',
  'wave1-cf-publisher.mjs',
  'wave1-native-artifact.mjs',
  'wave1-native-candidate.mjs',
  'wave1-native-emitted-observability.mjs',
  'wave1-native-history-baseline.mjs',
  'wave1-native-history-reads.mjs',
  'wave1-native-history-transport.mjs',
  'wave1-native-production.mjs',
  'wave1-native-production-guards.mjs',
  'wave1-native-production-history.mjs',
  'wave1-native-production-inputs.mjs',
  'wave1-native-production-resolution.mjs',
  'wave1-native-production-topology.mjs',
  'wave1-native-publish.mjs',
  'wave1-native-receipt-download.mjs',
  'wave1-native-upload-limits.mjs',
  'wave1-production-supersede.mjs',
]);

// Only fixed operations and known names cross the diagnostic boundary. Numeric
// run and page coordinates are safe to retain. URLs, cursors and Cloudflare IDs stay out.
function readTarget(url, worker, scope, receiptCoordinates) {
  const { hostname, pathname, searchParams } = new URL(url);
  const page = searchParams.get('page');
  const position =
    page && /^[1-9][0-9]{0,3}$/u.test(page) ? ` (page ${page})` : '';
  const segments = pathname.split('/');
  const resource = segments.at(-1);
  if (hostname === 'api.cloudflare.com') {
    if (resource === 'domains')
      return ['Cloudflare Workers Custom Domains', worker];
    if (resource === 'zones') return ['Cloudflare zone inventory', worker];
    if (resource === 'routes') return ['Cloudflare Workers zone routes', scope];
    if (workerReads.has(resource))
      return [workerReads.get(resource), worker + position];
    if (segments.at(-2) === 'versions')
      return ['Cloudflare Workers version detail', scope];
    return ['Cloudflare control-plane read', worker];
  }
  if (hostname === 'api.github.com') {
    if (resource === 'runs' && workflowNames.has(segments.at(-2)))
      return ['GitHub publication workflow runs', segments.at(-2) + position];
    if (resource === 'jobs') {
      const run =
        /\/actions\/runs\/(\d{1,16})\/attempts\/(\d{1,3})\/jobs$/u.exec(
          pathname
        );
      return [
        'GitHub publication run attempt jobs',
        run
          ? `${worker} (run ${run[1]}, attempt ${run[2]})${position}`
          : worker + position,
      ];
    }
    if (resource === 'artifacts') {
      const run = /\/actions\/runs\/(\d{1,16})\/artifacts$/u.exec(pathname);
      const attempt = /-(\d{1,3})$/u.exec(searchParams.get('name') ?? '');
      const target = run
        ? worker +
          ' (run ' +
          run[1] +
          (attempt ? ', attempt ' + attempt[1] : '') +
          ')'
        : worker;
      return [
        searchParams.has('name')
          ? 'GitHub publication receipt inventory'
          : 'GitHub publication run ownership artifacts',
        target,
      ];
    }
    if (resource === 'zip')
      return [
        'GitHub publication receipt download',
        receiptTarget(worker, receiptCoordinates),
      ];
    if (pathname.includes('/git/ref/tags/wave1-baseline/'))
      return ['GitHub owner publication baseline ref', worker];
    if (segments.at(-2) === 'tags')
      return ['GitHub owner publication baseline tag', worker];
    if (segments.at(-2) === 'runs' && receiptCoordinates)
      return [
        'GitHub owner publication baseline run',
        receiptTarget(worker, receiptCoordinates),
      ];
    if (segments.at(-2) === 'compare')
      return ['GitHub publication source comparison', worker];
    return ['GitHub control-plane read', worker];
  }
  return [
    'GitHub publication receipt storage',
    receiptTarget(worker, receiptCoordinates),
  ];
}

function receiptTarget(worker, coordinates) {
  if (
    !Number.isSafeInteger(coordinates?.run) ||
    coordinates.run < 1 ||
    !Number.isSafeInteger(coordinates.attempt) ||
    coordinates.attempt < 1 ||
    coordinates.attempt > 999
  )
    return worker;
  return (
    worker +
    ' (run ' +
    coordinates.run +
    ', attempt ' +
    coordinates.attempt +
    ')'
  );
}

function assertionSource(error) {
  for (const match of String(error?.stack ?? '').matchAll(
    /^\s+at [^\n]*file:\/\/[^\n]*\/scripts\/ci\/([a-z0-9.-]+):(\d{1,5}):(\d{1,5})\)?$/gmu
  )) {
    if (sourceFiles.has(match[1])) return `scripts/ci/${match[1]}:${match[2]}`;
  }
}

function assertionType(value) {
  if (value === undefined) return 'absent';
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array (values withheld)';
  return typeof value + ' (value withheld)';
}

function observedHttpStatus(error, check) {
  if (error instanceof CompareHttpError) return `HTTP ${error.status}`;
  if (error?.code !== 'ERR_ASSERTION' || error.generatedMessage !== false)
    return;
  const observation =
    /^Required control-plane observation failed \(([1-5]\d{2})\): /u.exec(
      error.message
    );
  if (observation) return 'HTTP ' + observation[1];

  const receiptStatusCheck =
    (check === 'GitHub publication receipt download' &&
      error.message === 'Receipt download did not redirect') ||
    (check === 'GitHub publication receipt storage' &&
      error.message === 'Receipt download failed');
  if (
    receiptStatusCheck &&
    Number.isInteger(error.actual) &&
    error.actual >= 100 &&
    error.actual <= 599
  )
    return 'HTTP ' + error.actual;
}

function observedFailure(error, check) {
  const status = observedHttpStatus(error, check);
  if (status) return status;
  if (error instanceof CompareResponseError) return error.message;
  if (error?.code === 'ERR_WAVE1_RECEIPT_DECODE')
    return 'publication receipt archive decode failed';
  if (error instanceof PublicationHistoryBudgetError)
    return (
      'publication history budget exhausted (' +
      error.kind +
      ', limit ' +
      error.limit +
      ')'
    );
  if (error instanceof PublicationHistoryBaselineError)
    return 'owner publication baseline refused (' + error.kind + ')';
  if (error?.name === 'TimeoutError') return 'timed out';
  if (error?.name === 'AbortError') return 'aborted';
  if (error?.name === 'UploadLimitsError') return 'upload limits exceeded';
  if (error instanceof ScriptObservabilityPreflightError)
    return (
      error.detail +
      '; nothing was deployed; apply a release-authority-ACKed settings PATCH, then dispatch the release again'
    );
  if (error?.name === 'ObservabilityConfigError')
    return 'settings differ from the release profile';
  if (error instanceof NativeUploadError) return 'cf dry run failed';
  if (error instanceof SyntaxError)
    return 'invalid JSON or configuration syntax';
  if (error?.code === 'ERR_ASSERTION') {
    if (error.message === 'Provider observation failed')
      return 'Cloudflare success flag is false or absent';
    return assertionType(error.actual);
  }
  if (error?.code === 'ENOENT') return 'required file missing';
  if (error?.code === 'EACCES') return 'file access denied';
  if (error instanceof TypeError) return 'request or data shape error';
  return 'operation failed';
}

function stderrTail(failure) {
  const entries = failure.cfErrors ?? (failure.headline ? [{}] : []);
  // The provider free text can contain credentials even after generic
  // sanitization. Only the numeric code and a fixed marker are admitted.
  return entries.map(({ code }) => ({
    ...(Number.isSafeInteger(code) && code >= 0 && code <= 999_999_999
      ? { code }
      : {}),
    message: '[REDACTED]',
  }));
}

export function preflightDiagnostics({ app, worker, sha, env, enabled }) {
  const startedAt = Date.now();
  let current = {
    check: 'publication arguments',
    target: worker ?? app,
    expected: 'known app, full source SHA and preflight mode',
  };
  const reads = new WeakMap();
  let historyOutcome;
  const appendSummary = (title, detail) => {
    if (!env.GITHUB_STEP_SUMMARY) return;
    try {
      appendFileSync(
        env.GITHUB_STEP_SUMMARY,
        '\n### ' + title + '\n\n' + detail + '\n'
      );
    } catch {
      console.error('Unable to write the production preflight step summary');
    }
  };
  return {
    recordHistoryOutcome(outcome) {
      if (!enabled) return;
      historyOutcome = outcome;
      if (outcome === noPriorPublicationHistory.kind)
        appendSummary(
          'Wave-1 publication history',
          app + ' has no prior publication history.'
        );
      if (outcome === ownerBaselineOutcome)
        appendSummary(
          'Wave-1 publication history',
          app + ' reached the verified owner publication baseline.'
        );
    },
    mark(check, expected, target = worker ?? app, actual) {
      if (enabled) current = { check, target, expected, actual };
    },
    async read(
      url,
      operation,
      expected = 'HTTP 2xx with JSON',
      receiptCoordinates
    ) {
      if (!enabled) return operation();
      try {
        return await operation();
      } catch (error) {
        if (enabled && error instanceof Error && !reads.has(error)) {
          const budgetRead =
            error instanceof PublicationHistoryBudgetError && error.readUrl;
          const sameRead = !budgetRead || budgetRead === url;
          const [check, target] = readTarget(
            budgetRead || url,
            worker,
            current.target,
            sameRead ? receiptCoordinates : undefined
          );
          reads.set(error, {
            check,
            target,
            expected: sameRead
              ? expected
              : 'read within the GitHub REST budget',
          });
        }
        throw error;
      }
    },
    report(error) {
      if (!enabled) return;
      const context = reads.get(error) ?? current;
      const failure = {
        schema: 1,
        app,
        ...(worker ? { worker } : {}),
        ...(sha === env.GITHUB_SHA && /^[a-f0-9]{40}$/u.test(sha ?? '')
          ? { sha }
          : {}),
        step,
        ...context,
        actual: context.actual ?? observedFailure(error, context.check),
        exitCode,
        elapsedMs: Date.now() - startedAt,
        source: assertionSource(error),
      };
      if (historyOutcome) failure.historyOutcome = historyOutcome;
      if (error instanceof PublicationHistoryBaselineError)
        failure.historyOutcome = 'owner-publication-baseline-refused';
      if (error instanceof PublicationHistoryBudgetError) {
        failure.historyOutcome = 'publication-history-budget-exhausted';
        failure.historyBudget = { kind: error.kind, limit: error.limit };
        failure.lastHistoryRead = {
          check: context.check,
          target: context.target,
        };
      }
      if (error?.code === 'ERR_ASSERTION' && !reads.has(error)) {
        failure.assertion = {
          expected: assertionType(error.expected),
          actual: assertionType(error.actual),
        };
      }
      if (error instanceof NativeUploadError) {
        failure.childExitCode = error.uploadFailure.exitCode;
        failure.childSignal = error.uploadFailure.signal;
        failure.stderrTail = stderrTail(error.uploadFailure);
      }
      const line =
        `${step} (exit ${exitCode}): ${context.check} [${context.target}]; ` +
        `expected ${context.expected}; observed ${failure.actual}` +
        (failure.source ? ` (${failure.source})` : '') +
        (failure.childExitCode == null
          ? ''
          : `; cf exit ${failure.childExitCode}`);
      console.error(line);
      if (env.RUNNER_TEMP) {
        try {
          writeFileSync(
            resolve(
              env.RUNNER_TEMP,
              `${app}-production-preflight-failure.json`
            ),
            `${JSON.stringify(failure, null, 2)}\n`,
            { mode: 0o600, flag: 'wx' }
          );
        } catch {
          console.error(
            'Unable to write the production preflight failure receipt'
          );
        }
      }
      appendSummary('Wave-1 preflight failed', line);
    },
  };
}
