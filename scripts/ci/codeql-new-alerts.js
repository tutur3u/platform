#!/usr/bin/env node
// Fails a pull request only for high/critical CodeQL results the diff
// introduced. Pre-existing alerts are tracked by the findings register, so the
// baseline is the latest eligible default-branch analysis for the same category
// at another SHA. Match results by rule and GitHub's primary location fingerprint.
const child = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { env } = process;

const highSeverity = 7;
// At most 1,000 analyses are inspected for a category's baseline.
const maxAnalysisPages = 10;
// A result whose rule is unknown, or whose security-severity is missing, null,
// empty or not a plain number, is treated as critical: an unreadable severity
// must never pass as 0. The bootstrap jq gate in codeql.yml uses the same rule.
const unresolvedSeverity = 10;

function parseSeverity(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && /^[0-9]+(?:\.[0-9]+)?$/u.test(value)) {
    return Number(value);
  }
  return null;
}

function ruleSeverity(run, result) {
  const rules = [
    ...(run.tool?.driver?.rules ?? []),
    ...(run.tool?.extensions ?? []).flatMap(
      (extension) => extension.rules ?? []
    ),
  ];
  const rule =
    rules.find(
      (candidate) => candidate.id === (result.ruleId ?? result.rule?.id)
    ) ?? run.tool?.driver?.rules?.[result.ruleIndex ?? result.rule?.index];
  return (
    parseSeverity(rule?.properties?.['security-severity']) ?? unresolvedSeverity
  );
}

function findings(sarif) {
  return (sarif?.runs ?? []).flatMap((run) =>
    (run.results ?? []).map((result) => {
      const location = result.locations?.[0]?.physicalLocation;
      const artifact = location?.artifactLocation;
      const uri =
        artifact?.uri || run.artifacts?.[artifact?.index]?.location?.uri || '';
      const fingerprint =
        result.partialFingerprints?.primaryLocationLineHash ??
        `${uri}:${result.message?.text ?? ''}`;
      const ruleId = result.ruleId ?? result.rule?.id ?? 'unknown';
      return {
        key: JSON.stringify([ruleId, fingerprint]),
        line: location?.region?.startLine ?? 0,
        ruleId,
        severity: ruleSeverity(run, result),
        uri,
      };
    })
  );
}

// Use the complete git tree, not the partial scan or a sparse checkout, to
// distinguish a removed source from a second copy of the same finding.
function removedAtHead() {
  let paths;
  return (uri) => {
    if (!uri || /^(?:[a-z]+:|\/)/iu.test(uri)) return false;
    try {
      paths ??= new Set(
        child
          .execFileSync('git', ['ls-tree', '-rz', '--name-only', 'HEAD'], {
            encoding: 'utf8',
            maxBuffer: 64 * 1024 * 1024,
            stdio: ['ignore', 'pipe', 'ignore'],
          })
          .split('\0')
      );
      const decoded = decodeURIComponent(uri).replace(/^\.\//u, '');
      return (
        !decoded.split('/').some((p) => !p || p === '.' || p === '..') &&
        !paths.has(decoded) &&
        !paths.has(uri)
      );
    } catch {
      return false;
    }
  };
}

function newHighFindings(head, base, removed = removedAtHead()) {
  const remaining = findings(base).filter(
    ({ severity }) => severity >= highSeverity
  );
  const consume = (item, exact) => {
    const index = remaining.findIndex(
      (old) =>
        old.key === item.key &&
        (exact ? old.uri === item.uri : removed(old.uri))
    );
    if (index < 0) return false;
    remaining.splice(index, 1);
    return true;
  };
  const unmatched = findings(head).filter(
    (item) => item.severity >= highSeverity && !consume(item, true)
  );
  return unmatched.filter((item) => !consume(item, false));
}

function label(severity) {
  return severity >= 9 ? 'critical' : 'high';
}

function escapeAnnotation(value) {
  return String(value)
    .replaceAll('%', '%25')
    .replaceAll('\r', '%0D')
    .replaceAll('\n', '%0A');
}

async function github(url, accept) {
  const response = await fetch(url, {
    headers: {
      accept,
      authorization: `Bearer ${env.GITHUB_TOKEN}`,
      'x-github-api-version': '2022-11-28',
    },
  });
  if (!response.ok)
    throw new Error(`GET ${url} failed with ${response.status}`);
  return response.json();
}

// The nightly full scan runs as a workflow_call from security-checks.yaml, so
// its runs list under that workflow, never under codeql.yml. Only its
// scheduled or dispatched runs execute CodeQL.
const baselineWorkflows = [
  { file: 'codeql.yml', events: null },
  { file: 'security-checks.yaml', events: ['schedule', 'workflow_dispatch'] },
];

async function completedMainCodeql(api, repo, sha) {
  const query = new URLSearchParams({
    head_sha: sha,
    per_page: '20',
    status: 'completed',
  });
  for (const { file, events } of baselineWorkflows) {
    const body = await github(
      `${api}/repos/${repo}/actions/workflows/${file}/runs?${query}`,
      'application/vnd.github+json'
    );
    const runs = Array.isArray(body?.workflow_runs) ? body.workflow_runs : [];
    // A completed success or failure counts, including the nightly scan or a
    // dispatch on main. A cancelled-only SHA is not a baseline: the next
    // finished run still has to cover everything since the last real one.
    if (
      runs.some(
        (run) =>
          run.head_sha === sha &&
          run.head_branch === 'main' &&
          (!events || events.includes(run.event)) &&
          (run.conclusion === 'success' || run.conclusion === 'failure')
      )
    )
      return true;
  }
  return false;
}

function ancestor(sha, base) {
  // Main may have advanced after checkout. Missing newer objects do not
  // disqualify an older baseline. A missing queue base is always fatal.
  const objects = child.spawnSync(
    'git',
    ['cat-file', '--batch-check=%(objecttype)'],
    {
      input: base + '\n' + sha + '\n',
      encoding: 'utf8',
    }
  );
  if (objects.status !== 0) throw new Error('Cannot inspect queue objects');
  const [baseType, candidateType] = objects.stdout.trimEnd().split('\n');
  if (baseType !== 'commit') throw new Error('Missing queue base');
  if (candidateType === sha + ' missing') return false;
  if (candidateType !== 'commit') throw new Error('Invalid baseline object');
  const check = child.spawnSync(
    'git',
    ['merge-base', '--is-ancestor', sha, base],
    { stdio: 'ignore' }
  );
  if (check.status !== 0 && check.status !== 1)
    throw new Error('Cannot verify baseline ancestry');
  return check.status === 0;
}

// Match the analysis timestamp to the actual producer, not another check
// that finished on the same commit. A scheduled scan uploads inside analyze.
async function completedProducer(api, repo, analysis, expected) {
  const sha = analysis.commit_sha;
  const time = Date.parse(analysis.created_at);
  const workflow = baselineWorkflows.find(
    ({ file }) =>
      analysis.analysis_key === '.github/workflows/' + file + ':analyze'
  );
  if (!workflow || !Number.isFinite(time) || analysis.ref !== 'refs/heads/main')
    return false;
  const nightly = workflow.file === 'security-checks.yaml';
  const category = analysis.category.slice('/language:'.length);
  const name = (nightly ? 'codeql / ' : '') + 'Analyze (' + category + ')';
  const root = api + '/repos/' + repo + '/actions';
  const accept = 'application/vnd.github+json';
  const runs = await github(
    root +
      '/workflows/' +
      workflow.file +
      '/runs?head_sha=' +
      sha +
      '&status=completed&per_page=100',
    accept
  );
  for (const r of runs.workflow_runs) {
    if (
      r.head_sha !== sha ||
      r.head_branch !== 'main' ||
      r.path !== '.github/workflows/' + workflow.file ||
      !(workflow.events ?? ['push', 'workflow_dispatch']).includes(r.event) ||
      !['success', 'failure'].includes(r.conclusion) ||
      r.status !== 'completed' ||
      !Number.isSafeInteger(r.id) ||
      !Number.isSafeInteger(r.run_attempt) ||
      !(
        Date.parse(r.run_started_at) <= time && time <= Date.parse(r.updated_at)
      )
    )
      continue;
    const jobs = await github(
      root +
        '/runs/' +
        r.id +
        '/attempts/' +
        r.run_attempt +
        '/jobs?per_page=100',
      accept
    );
    const matches = jobs.jobs.filter((j) => j.name === name);
    if (matches.length !== 1 || jobs.total_count !== jobs.jobs.length) continue;
    const [job] = matches;
    if (
      job.head_sha !== sha ||
      job.run_id !== r.id ||
      job.run_attempt !== r.run_attempt ||
      job.status !== 'completed' ||
      !['success', 'failure'].includes(job.conclusion)
    )
      continue;
    const step = (name) => {
      const steps = job.steps.filter((s) => s.name === name);
      return steps.length === 1 && steps[0].conclusion === 'success'
        ? steps[0]
        : null;
    };
    const analyze = step('Perform CodeQL analysis');
    const upload =
      r.event === 'schedule' ? analyze : step('Upload main CodeQL results');
    if (
      analyze &&
      upload &&
      step('Verify stored CodeQL counts') &&
      jobs.jobs.some(
        (proof) =>
          proof.name ===
            (nightly ? 'codeql / ' : '') + 'CodeQL counts ' + expected &&
          proof.run_id === r.id &&
          proof.run_attempt === r.run_attempt &&
          proof.head_sha === sha &&
          proof.status === 'completed' &&
          proof.conclusion === 'success'
      ) &&
      Date.parse(upload.started_at) <= time &&
      time <= Date.parse(upload.completed_at)
    )
      return true;
  }
  return false;
}

async function baselineSarif({ category, headSha, ref, repo, queueBase }) {
  const api = (env.GITHUB_API_URL || 'https://api.github.com').replace(
    /\/$/u,
    ''
  );
  // Analyses of every category are listed newest first, and frequent
  // categories (one per main push) can bury a daily one, so page until the
  // newest completed analysis of this category is found, within a fixed bound.
  let analysis;
  for (let page = 1; page <= maxAnalysisPages && !analysis; page += 1) {
    const query = new URLSearchParams({
      page: String(page),
      per_page: '100',
      ref,
      tool_name: 'CodeQL',
    });
    const analyses = await github(
      `${api}/repos/${repo}/code-scanning/analyses?${query}`,
      'application/vnd.github+json'
    );
    if (!Array.isArray(analyses)) break;
    for (const candidate of analyses) {
      if (candidate.category !== category || candidate.error) continue;
      if (!/^[0-9a-f]{40}$/u.test(candidate.commit_sha ?? '')) continue;
      // A finished attempt can upload SARIF for this SHA after a failed gate.
      if (candidate.commit_sha === headSha) continue;
      if (queueBase) {
        if (!ancestor(candidate.commit_sha, queueBase)) continue;
        const sarif = await github(
          api + '/repos/' + repo + '/code-scanning/analyses/' + candidate.id,
          'application/sarif+json'
        );
        // A corrupt eligible report stops selection. Never hide it with an older baseline.
        const expected = receipt(candidate, sarif, false);
        if (!(await completedProducer(api, repo, candidate, expected)))
          continue;
        return { commitSha: candidate.commit_sha, sarif };
      }
      if (!(await completedMainCodeql(api, repo, candidate.commit_sha)))
        continue;
      analysis = candidate;
      break;
    }
    if (analyses.length < 100) break;
  }
  if (!analysis) throw new Error(`no ${category} analysis on ${ref}`);
  return {
    commitSha: analysis.commit_sha,
    sarif: await github(
      `${api}/repos/${repo}/code-scanning/analyses/${analysis.id}`,
      'application/sarif+json'
    ),
  };
}

// The analysis output must exist and be well formed: no SARIF file, an
// unreadable or malformed one, or one without runs means CodeQL did not
// produce results, which must never read as "no new findings".
function readHeadSarif(sarifDir) {
  let names;
  try {
    names = fs.readdirSync(sarifDir).filter((file) => file.endsWith('.sarif'));
  } catch {
    throw new Error(
      'CodeQL output unavailable: the SARIF directory is unreadable'
    );
  }
  if (names.length === 0) {
    throw new Error('CodeQL output unavailable: no SARIF file to gate');
  }
  return names.map((name) => {
    let sarif;
    try {
      sarif = JSON.parse(fs.readFileSync(path.join(sarifDir, name), 'utf8'));
    } catch {
      throw new Error(
        'CodeQL output unavailable: a SARIF file is unreadable or malformed'
      );
    }
    if (!Array.isArray(sarif?.runs) || sarif.runs.length === 0) {
      throw new Error('CodeQL output unavailable: a SARIF file has no runs');
    }
    return sarif;
  });
}

function requireComplete(sarif, category, sha, local) {
  const invalid = () => {
    throw new Error('Incomplete CodeQL analysis');
  };
  if (!Array.isArray(sarif?.runs) || !sarif.runs.length) invalid();
  for (const run of sarif.runs) {
    const id = run?.automationDetails?.id;
    if (
      (id !== category && id !== category + '/') ||
      run?.tool?.driver?.name !== 'CodeQL' ||
      !Array.isArray(run.results)
    )
      invalid();
    const rules = [run.tool.driver, ...(run.tool.extensions ?? [])].flatMap(
      (pack) => pack.rules ?? []
    );
    const ids = new Set(rules.map((rule) => rule.id).filter(Boolean));
    if (!ids.size) invalid();
    // GitHub's SARIF representation can omit invocations. In that case the
    // producing language and upload steps were verified via the Actions API.
    if (local || run.invocations !== undefined) {
      if (
        !Array.isArray(run.invocations) ||
        !run.invocations.length ||
        !run.invocations.every((i) => i?.executionSuccessful === true)
      )
        invalid();
    }
    for (const info of run.versionControlProvenance ?? []) {
      if (
        (info.revisionId && info.revisionId !== sha) ||
        (info.branch &&
          info.branch !== (local ? env.GITHUB_REF : 'refs/heads/main')) ||
        (info.repositoryUri &&
          info.repositoryUri.replace(/\.git$/u, '') !==
            'https://github.com/' + env.GITHUB_REPOSITORY)
      )
        invalid();
    }
    for (const item of run.results) {
      const loc = item?.locations?.[0]?.physicalLocation?.artifactLocation;
      const indexed = run.artifacts?.[loc?.index]?.location?.uri;
      if (
        !ids.has(item?.ruleId ?? item?.rule?.id) ||
        !(loc?.uri || indexed) ||
        (loc.uri && indexed && loc.uri !== indexed)
      )
        invalid();
    }
  }
}

// GitHub reserializes SARIF and may add fingerprints, so hash the sorted
// result multiset rather than the transport bytes. Keep duplicates.
function receipt(analysis, report, local) {
  const { commit_sha: sha, category, id } = analysis;
  if (
    !/^[a-f0-9]{40}$/u.test(sha ?? '') ||
    !/^\/language:(actions|javascript-typescript|python)$/u.test(category) ||
    !Number.isSafeInteger(id) ||
    id < 1
  )
    throw new Error('Invalid analysis identity');
  requireComplete(report, category, sha, local);
  const rows = findings(report);
  if (rows.length !== analysis.results_count)
    throw new Error('Result count mismatch');
  const critical = rows.filter((r) => r.severity >= 9).length;
  const high = rows.filter((r) => r.severity >= 7 && r.severity < 9).length;
  const items = rows
    .map((r) => JSON.stringify([r.ruleId, r.uri, r.line, r.severity]))
    .sort();
  const digest = createHash('sha256')
    .update(JSON.stringify(items))
    .digest('hex');
  return [
    sha,
    category.slice(10),
    id,
    rows.length,
    high,
    critical,
    digest,
  ].join(':');
}

async function recordMain(dir, category) {
  const upload = env.UPLOAD_ID;
  if (
    env.GITHUB_REF !== 'refs/heads/main' ||
    !['push', 'schedule', 'workflow_dispatch'].includes(
      env.GITHUB_EVENT_NAME
    ) ||
    !/^[a-f0-9-]{36}$/iu.test(upload ?? '')
  )
    throw new Error('Invalid upload');
  const root =
    'https://api.github.com/repos/' +
    env.GITHUB_REPOSITORY +
    '/code-scanning/analyses';
  const list = await github(
    root + '?sarif_id=' + upload,
    'application/vnd.github+json'
  );
  if (!Array.isArray(list) || list.length !== 1)
    throw new Error('Ambiguous analysis');
  const [analysis] = list;
  if (
    analysis.sarif_id !== upload ||
    analysis.commit_sha !== env.GITHUB_SHA ||
    analysis.ref !== env.GITHUB_REF ||
    analysis.category !== category ||
    analysis.error
  )
    throw new Error('Wrong analysis');
  const local = { runs: readHeadSarif(dir).flatMap((s) => s.runs) };
  const expected = receipt(analysis, local, true);
  const stored = await github(
    root + '/' + analysis.id,
    'application/sarif+json'
  );
  if (receipt(analysis, stored, false) !== expected)
    throw new Error('Stored analysis differs');
  fs.appendFileSync(
    env.GITHUB_OUTPUT,
    category.slice(10) + '=' + expected + '\n'
  );
  console.log(expected);
}

async function main(argv = process.argv.slice(2)) {
  const [sarifDir, category, mode, queueBase] = argv;
  if (mode === '--record-main') return recordMain(sarifDir, category);
  const strict = mode === '--queue-receipt';
  const head = { runs: readHeadSarif(sarifDir).flatMap(({ runs }) => runs) };
  if (strict) {
    requireComplete(head, category, env.GITHUB_SHA, true);
    if (
      !/^[a-f0-9]{40}$/u.test(queueBase ?? '') ||
      !/^[a-f0-9]{40}$/u.test(env.GITHUB_SHA ?? '') ||
      env.BASELINE_REF !== 'refs/heads/main' ||
      !/^\/language:(actions|javascript-typescript|python)$/u.test(category)
    )
      throw new Error('Invalid queue comparison inputs');
  }
  const headHigh = findings(head).filter(
    ({ severity }) => severity >= highSeverity
  );
  let fresh;
  let baselineCommit = 'none';
  try {
    const base = await baselineSarif({
      category,
      headSha: env.GITHUB_SHA,
      ref: env.BASELINE_REF,
      repo: env.GITHUB_REPOSITORY,
      queueBase: strict ? queueBase : undefined,
    });
    if (strict) requireComplete(base.sarif, category, base.commitSha, false);
    baselineCommit = base.commitSha;
    fresh = newHighFindings(head, base.sarif);
  } catch (error) {
    if (strict) throw new Error('Queue baseline unavailable or incomplete');
    // Without a baseline nothing proves a high result pre-existed.
    console.error(`CodeQL baseline unavailable: ${error.message}`);
    fresh = headHigh;
  }
  if (strict) {
    console.log(
      `compared ${baselineCommit} ${env.GITHUB_SHA} ${category} ${fresh.length}`
    );
    if (fresh.length) process.exitCode = 1;
    return;
  }
  console.log(
    `${category}: ${headHigh.length} high/critical result(s) at head, ${fresh.length} not in the ${env.BASELINE_REF} baseline (${baselineCommit}).`
  );
  if (fresh.length > 0) {
    for (const { line, ruleId, severity, uri } of fresh) {
      const location = uri ? `${uri}:${line}` : 'unknown location';
      console.log(
        `::error::${escapeAnnotation(`CodeQL ${label(severity)} result: ${ruleId} at ${location}`)}`
      );
    }
    const critical = fresh.filter(
      ({ severity }) => label(severity) === 'critical'
    ).length;
    console.log(
      `::error::${fresh.length} new high/critical CodeQL result(s) (${critical} critical, ${fresh.length - critical} high); review them in the repository's Security tab (code scanning, category ${category}).`
    );
    process.exitCode = 1;
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(
      process.argv[4] === '--record-main'
        ? 'CodeQL count verification failed'
        : error.message
    );
    process.exitCode = 1;
  });
}

module.exports = {
  receipt,
  readHeadSarif,
  requireComplete,
  findings,
  main,
  highSeverity,
  newHighFindings,
  unresolvedSeverity,
};
