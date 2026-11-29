const fs = require('node:fs');
const path = require('node:path');
const { runCommand } = require('./run-command.js');
const { prepareTypeCheck } = require('./type-check-prerequisites.js');
const { classifyDiagnostics, typeCheckProjects } = require('./type-check.js');
const { TSRS_PROJECTS, prefersTsrs } = require('./tsrs.js');
const {
  compareDiagnostics,
  diagnosticKey,
  runChecker,
} = require('../ts-diagnostics.js');

const MAX_PRINTED_DIAGNOSTICS = 40;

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
  const totals = {
    blocking: [],
    advisory: 0,
    ignored: 0,
    environmentGapCandidates: [],
  };
  const used = { tsc: 0, tsrs: 0 };
  let shadowCount = 0;
  const parityOutput = [];
  const check = (name, project) => {
    const result = runChecker(context.checkers[name], project, {
      cwd: context.root,
      env: context.env,
      spawn: context.spawn,
      timer: null,
    });
    return { result, groups: classifyDiagnostics(result.diagnostics, context) };
  };
  for (const project of projects) {
    let name =
      context.checkers.tsrs &&
      TSRS_PROJECTS.has(project) &&
      prefersTsrs(context.checker)
        ? 'tsrs'
        : 'tsc';
    let { result, groups } = check(name, project);
    // Positive and negative tsrs outcomes are advisory; tsc alone decides.
    if (name === 'tsrs') {
      shadowCount++;
      const shadow = result;
      name = 'tsc';
      ({ result, groups } = check(name, project));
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
    totals.blocking.push(...groups.blocking);
    totals.environmentGapCandidates.push(...groups.environmentGapCandidates);
    totals.advisory += groups.advisory.length;
    totals.ignored += groups.ignored.length;
  }
  const notes = [
    Object.entries(used)
      .filter(([, count]) => count)
      .map(([name, count]) => `${name} x${count}`)
      .join(', '),
  ];
  if (shadowCount) notes.push(`tsrs advisory x${shadowCount}`);
  if (totals.ignored) notes.push(`${totals.ignored} missing-dist ignored`);
  if (totals.advisory)
    notes.push(`${totals.advisory} advisory outside changed files`);
  if (totals.environmentGapCandidates.length)
    notes.push(
      `${totals.environmentGapCandidates.length} environment-gap candidate(s), still blocking`
    );
  const candidates = new Map(
    totals.environmentGapCandidates.map((entry) => [
      entry.diagnostic,
      entry.missingImports,
    ])
  );
  const printed = totals.blocking.slice(0, MAX_PRINTED_DIAGNOSTICS);
  const environment = printed.filter((entry) => candidates.has(entry));
  const output = printed
    .filter((entry) => !candidates.has(entry))
    .map(diagnosticKey);
  if (environment.length) {
    output.push(
      'Environment-gap candidates (still blocking; causality unverified):'
    );
    for (const diagnostic of environment) {
      output.push(diagnosticKey(diagnostic));
      output.push(
        ...candidates
          .get(diagnostic)
          .map(
            (entry) =>
              `  Same-file missing declaration: ${diagnosticKey(entry)}`
          )
      );
    }
    output.push(
      'Build the missing workspace declarations and rerun to qualify these diagnostics.'
    );
  }
  return {
    status: totals.blocking.length ? 'fail' : 'pass',
    detail: notes.join(', '),
    parityOutput: parityOutput.join('\n'),
    output: output.join('\n'),
  };
}

function runStep(step, context) {
  if (step.inline) return { status: step.inline() ? 'pass' : 'fail' };
  if (step.typeCheck) return runTypeCheck(step, context);
  return runCommand(step, context);
}

const ICONS = { pass: 'ok  ', fail: 'FAIL', advisory: 'warn', skip: 'skip' };

function runChecks(steps, context, log = console.log) {
  const results = [];
  for (const step of steps) {
    const started = Date.now();
    const result = runStep(step, context);
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    results.push({ step, ...result });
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
    if (result.status === 'fail' && context.failFast) break;
  }
  return results;
}

module.exports = { runChecks, runStep, runTypeCheck };
