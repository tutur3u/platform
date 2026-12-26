const fs = require('node:fs');
const path = require('node:path');
const { splitByHostTools } = require('../host-tools.js');
const { driveAsync, driveSync } = require('./drive-commands.js');
const { runStepsTogether } = require('./parallel-steps.js');
const { commandRequests } = require('./run-command.js');
const { prepareTypeCheck } = require('./type-check-prerequisites.js');
const { typeCheckProjects } = require('./type-check.js');
const { typeCheckRequests } = require('./turbo-type-check.js');
const { TSRS_PROJECTS, prefersTsrs } = require('./tsrs.js');
const {
  compareDiagnostics,
  diagnosticKey,
  runChecker,
} = require('../ts-diagnostics.js');

const MAX_PRINTED_DIAGNOSTICS = 40;

// Compare tsrs with tsc per project (`--checker tsrs`). It follows a passing
// Turbo type-check, which leaves the workspace declarations built.
function runTypeCheck(step, context) {
  const { workspace, prerequisite } = step.typeCheck;
  const manifest = JSON.parse(
    fs.readFileSync(path.join(context.root, workspace, 'package.json'), 'utf8')
  );
  const projects = typeCheckProjects(workspace, manifest.scripts).filter(
    (project) => fs.existsSync(path.join(context.root, project))
  );
  if (!projects.length)
    return { status: 'skip', detail: 'no tsc type-check script' };
  const preparationFailure = prepareTypeCheck(
    prerequisite,
    workspace,
    projects,
    context
  );
  if (preparationFailure) return preparationFailure;
  const blocking = [];
  const used = { tsc: 0, tsrs: 0 };
  let shadowCount = 0;
  const parityOutput = [];
  const check = (name, project) =>
    runChecker(context.checkers[name], project, {
      cwd: context.root,
      env: context.env,
      spawn: context.spawn,
      timer: null,
    });
  for (const project of projects) {
    let name =
      context.checkers.tsrs &&
      TSRS_PROJECTS.has(project) &&
      prefersTsrs(context.checker)
        ? 'tsrs'
        : 'tsc';
    let result = check(name, project);
    // Positive and negative tsrs outcomes are advisory; tsc alone decides.
    if (name === 'tsrs') {
      shadowCount++;
      const shadow = result;
      name = 'tsc';
      result = check(name, project);
      const parity = compareDiagnostics(result.diagnostics, shadow.diagnostics);
      if (shadow.crashed || !parity.equal) {
        parityOutput.push(
          `advisory tsrs parity ${project}: ${parity.onlyActual.length} tsrs-only, ${parity.onlyExpected.length} tsc-only${shadow.crashed ? ', tsrs crashed' : ''}`
        );
        for (const [label, diagnostics] of Object.entries({
          'tsrs-only': parity.onlyActual,
          'tsc-only': parity.onlyExpected,
        })) {
          parityOutput.push(
            ...diagnostics
              .slice(0, MAX_PRINTED_DIAGNOSTICS)
              .map((diagnostic) => `[${label}] ${diagnosticKey(diagnostic)}`)
          );
        }
      }
    }
    used[name]++;
    if (result.crashed) {
      return {
        status: 'fail',
        detail: `${project} crashed`,
        output: result.output,
        parityOutput: parityOutput.join('\n'),
      };
    }
    blocking.push(...result.diagnostics);
  }
  const notes = [
    Object.entries(used)
      .filter(([, count]) => count)
      .map(([name, count]) => `${name} x${count}`)
      .join(', '),
  ];
  if (shadowCount) notes.push(`tsrs advisory x${shadowCount}`);
  return {
    status: blocking.length ? 'fail' : 'pass',
    detail: notes.join(', '),
    parityOutput: parityOutput.join('\n'),
    output: blocking
      .slice(0, MAX_PRINTED_DIAGNOSTICS)
      .map(diagnosticKey)
      .join('\n'),
  };
}

// Root tests this host cannot run are left out and reported as not checked.
function* scriptTestRequests(step, context) {
  const tests = step.args.filter((arg) => !arg.startsWith('-'));
  const { runnable, blocked, notice } = splitByHostTools(tests, {
    root: context.root,
    available: context.hasRuby,
  });
  if (!notice) return yield* commandRequests(step, context);
  const args = step.args.filter((arg) => !blocked.includes(arg));
  const result = runnable.length
    ? yield* commandRequests({ ...step, args }, context)
    : null;
  return result && result.status !== 'pass'
    ? result
    : { status: 'unchecked', reason: 'tool', detail: notice };
}

function* stepRequests(step, context) {
  if (step.inline) return { status: step.inline() ? 'pass' : 'fail' };
  if (step.typeChecks)
    return yield* typeCheckRequests(step.typeChecks, context);
  if (step.typeCheck) return runTypeCheck(step, context);
  if (step.heavy && context.typeCheck?.host) {
    return {
      status: 'unchecked',
      reason: 'host',
      detail: context.typeCheck.host,
    };
  }
  if (step.id === 'script-tests')
    return yield* scriptTestRequests(step, context);
  return yield* commandRequests(step, context);
}

function runStep(step, context) {
  return driveSync(stepRequests(step, context), context.spawn);
}

const ICONS = {
  pass: 'ok  ',
  fail: 'FAIL',
  advisory: 'warn',
  skip: 'skip',
  unchecked: 'NOT CHECKED',
};

// Every selected workspace shares one Turbo run. Its step sits where the first
// type-check step was, and a tsrs comparison follows only a passing run.
function groupTypeChecks(steps, context) {
  const typeSteps = steps.filter((step) => step.typeCheck);
  if (!typeSteps.length) return steps;
  const first = steps.indexOf(typeSteps[0]);
  return [
    ...steps.slice(0, first),
    {
      id: 'type-check',
      label: `type-check (${typeSteps.length} workspaces)`,
      typeChecks: typeSteps,
      then: context.checker === 'tsrs' ? typeSteps : [],
    },
    ...steps.slice(first).filter((step) => !step.typeCheck),
  ];
}

function reportStep(step, result, milliseconds, log) {
  const seconds = (milliseconds / 1000).toFixed(1);
  log(
    `${ICONS[result.status]} ${step.label} (${seconds}s)${result.detail ? ` - ${result.detail}` : ''}`
  );
  if (result.parityOutput) log(result.parityOutput.replace(/^/gm, '     '));
  if (result.status === 'fail' || result.status === 'advisory') {
    if (result.output) log(result.output.replace(/^/gm, '     '));
    for (const hint of [step.failureHint, step.fixHint].filter(Boolean)) {
      log(`     hint: ${hint}`);
    }
  }
}

/**
 * Returns the results in planned order. With `context.concurrency` above 1 the
 * steps overlap where their footprints allow it, and this returns a promise.
 */
function runChecks(steps, context, log = console.log) {
  const results = [];
  const queue = [...groupTypeChecks(steps, context)];
  const report = (step, result, milliseconds) => {
    results.push({ step, ...result });
    reportStep(step, result, milliseconds, log);
  };
  if (context.concurrency > 1)
    return runStepsTogether(queue, {
      root: context.root,
      limit: context.concurrency,
      execute: (step, spawn) => driveAsync(stepRequests(step, context), spawn),
      report,
    }).then(() => results);
  while (queue.length) {
    const step = queue.shift();
    const started = Date.now();
    const result = runStep(step, context);
    report(step, result, Date.now() - started);
    if (result.status === 'pass' && step.then) queue.unshift(...step.then);
    if (result.status === 'fail' && context.failFast) break;
  }
  return results;
}

module.exports = { runChecks, runStep, runTypeCheck };
