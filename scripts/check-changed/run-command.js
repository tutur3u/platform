'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { prepareVitestResult } = require('./vitest-result.js');
const { pinVitestTsconfig } = require('./vitest-tsconfig-pin.js');

// Whether a failed step had no file to check: every file exists, and the same
// command passes once unmatched files are allowed. Any other error fails again.
function* matchedNothing({ command, whenUnmatched }, options) {
  if (!whenUnmatched) return false;
  const { args, files } = whenUnmatched;
  if (!files.every((file) => fs.existsSync(path.join(options.cwd, file))))
    return false;
  const { error, status } = yield [command, args, options];
  return !error && status === 0;
}

/** Yields the step's command; see drive-commands.js. */
function* commandRequests(step, context) {
  const missing = step.requiredFiles?.filter(
    (file) =>
      !fs
        .statSync(path.join(context.root, file), { throwIfNoEntry: false })
        ?.isFile()
  );
  if (missing?.length) {
    const detail = `missing workspace build artifacts: ${missing.join(', ')}`;
    return {
      status: 'fail',
      detail: step.missingFilesHint
        ? `${detail}. ${step.missingFilesHint}`
        : detail,
    };
  }
  const timedOut = () => ({
    status: 'unchecked',
    reason: 'timeout',
    detail: 'the time limit of the commit hook was reached',
  });
  const timeout = context.deadline && context.deadline - Date.now();
  if (timeout <= 0) return timedOut();
  const prefix = step.heavy && context.ttr ? context.ttr : [];
  const pin = (context.pinVitestTsconfig ?? pinVitestTsconfig)(
    step,
    context.root
  );
  let temporaryCwd;
  let report;
  try {
    if (step.temporaryCwd) {
      temporaryCwd = fs.mkdtempSync(path.join(os.tmpdir(), 'check-changed-'));
    }
    const cwd = temporaryCwd ?? path.join(context.root, step.cwd ?? '');
    if (step.id.startsWith('vitest:')) {
      report = prepareVitestResult(cwd, step.explicitVitestTests, {
        env: context.env ?? process.env,
        root: context.root,
      });
    }
    const [command, ...args] = [
      ...prefix,
      step.command,
      ...pin.args,
      ...(report?.args ?? []),
    ];
    const options = {
      cwd,
      encoding: 'utf8',
      env: report
        ? { ...(context.env ?? process.env), ...report.env }
        : context.env,
      maxBuffer: 64 * 1024 * 1024,
      ...(timeout && { timeout }),
    };
    const result = yield [command, args, options];
    if (timeout && result.error?.code === 'ETIMEDOUT') return timedOut();
    if (result.error) return { status: 'fail', detail: result.error.message };
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
    if (result.status !== 0) {
      if (yield* matchedNothing(step, options))
        return { status: 'skip', detail: step.whenUnmatched.detail };
      return { status: step.advisory ? 'advisory' : 'fail', output };
    }
    const detail = report?.error();
    return detail ? { status: 'fail', detail, output } : { status: 'pass' };
  } finally {
    report?.cleanup();
    pin.cleanup();
    if (temporaryCwd) fs.rmSync(temporaryCwd, { recursive: true, force: true });
  }
}

module.exports = { commandRequests };
