#!/usr/bin/env node
// Reports the route findings one change is answerable for: a route or shared
// file it touches, or a finding the base does not have. The daily inventory
// keeps reporting everything else.
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const {
  allFindings,
  describeFinding,
  scanInventory,
} = require('./security-route-permissions');

const findingKey = ({ kind, file }) => `${kind}:${file}`;

function selectFindings(current, known, changed) {
  const before = new Map(known.map((entry) => [findingKey(entry), entry]));
  return current.filter((finding) => {
    const old = before.get(findingKey(finding));
    if (!old || changed.has(finding.file)) return true;
    // A route that changes, or starts to rely on the file, needs its review.
    return (finding.routes ?? []).some(
      (route) => changed.has(route) || !old.routes.includes(route)
    );
  });
}

function unreviewedFiles(findings) {
  return new Set(
    findings.flatMap(({ file, routes = [] }) => [file, ...routes])
  );
}

function changedFiles(base) {
  return new Set(
    execFileSync(
      'git',
      ['diff', '--name-only', '--no-renames', '-z', base, 'HEAD'],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
    )
      .split('\0')
      .filter(Boolean)
  );
}

// `earlierReport` is what the base version of this check wrote for the same
// change. It is given only when the change edits the check itself.
function run([base, baseTree, output, earlierReport, ...extra]) {
  if (!output || extra.length)
    throw new Error(
      'Usage: security-route-changes.js <base> <base-tree> <report> [earlier-report]'
    );
  const current = allFindings(scanInventory());
  const earlier = earlierReport
    ? JSON.parse(fs.readFileSync(earlierReport, 'utf8'))
    : null;
  const known = earlier?.known ?? allFindings(scanInventory(baseTree));
  const findings = selectFindings(current, known, changedFiles(base));
  fs.writeFileSync(
    output,
    `${JSON.stringify({ findings, current, known }, null, 2)}\n`
  );
  if (earlier) {
    const still = unreviewedFiles(current);
    for (const file of unreviewedFiles(earlier.current))
      if (!still.has(file))
        console.log(`Reported only by the base version of this check: ${file}`);
  }
  for (const finding of findings) console.error(describeFinding(finding));
  console.log(
    `Route permission check: ${findings.length} finding(s) in this change.`
  );
  return findings.length ? 1 : 0;
}

if (require.main === module) {
  // 1 means findings and 2 means the check could not run.
  try {
    process.exitCode = run(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}

module.exports = { selectFindings };
