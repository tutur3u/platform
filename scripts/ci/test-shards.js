const fs = require('node:fs');
const path = require('node:path');
// The longest suites. Every shard runs its own part of their test files, half of
// them in each lane.
const SPLIT = [
  ['@tuturuuu/web', '@tuturuuu/meet-core'],
  ['@tuturuuu/ui', '@tuturuuu/tasks-ui'],
];
// Turbo commands that run side by side on one runner.
const LANES = SPLIT.length;
// Suites of a minute or more took about this long per test file on main.
const SECONDS_PER_FILE = 0.6;
// From here on a suite matters for the balance, so it is placed by its size
// even when its time is only estimated, and the log asks for a measured time.
const LONG_SECONDS = 60;

const EXCLUDED = new Set([
  'node_modules',
  '.next',
  '.turbo',
  '.git',
  'dist',
  'build',
  'coverage',
]);

// Counts only balance work. Vitest remains responsible for discovering and
// executing each workspace's complete suite with its own configuration.
function testWeight(directory) {
  let count = 0;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory() && !EXCLUDED.has(entry.name)) {
      count += testWeight(path.join(directory, entry.name));
    } else if (
      entry.isFile() &&
      /\.(test|spec)\.[cm]?[jt]sx?$/.test(entry.name)
    ) {
      count++;
    }
  }
  return count;
}

function discoverPackages(root) {
  const packages = [];
  for (const parent of ['apps', 'packages']) {
    for (const entry of fs.readdirSync(path.join(root, parent), {
      withFileTypes: true,
    })) {
      if (!entry.isDirectory()) continue;
      const directory = path.join(root, parent, entry.name);
      const manifest = path.join(directory, 'package.json');
      if (!fs.existsSync(manifest)) continue;
      const pkg = JSON.parse(fs.readFileSync(manifest, 'utf8'));
      if (!pkg.scripts?.test || pkg.name === '@tuturuuu/tanstack-web') continue;
      if (!/^(?:@[a-z0-9_-]+\/)?[a-z0-9_-]+$/.test(pkg.name)) {
        throw new Error(`Invalid test workspace name in ${manifest}`);
      }
      packages.push({
        name: pkg.name,
        weight: Math.max(1, testWeight(directory)),
      });
    }
  }
  if (!packages.length) throw new Error('No test workspaces found');
  if (new Set(packages.map((pkg) => pkg.name)).size !== packages.length) {
    throw new Error('Duplicate test workspace names');
  }
  return packages;
}

function planShards(packages, total) {
  return planLanes(packages, total, () => 0);
}

const isSmallEstimate = ({ estimated, weight }) =>
  Boolean(estimated) && weight < LONG_SECONDS;

// `reserved` is the time a lane already needs for other work.
function planLanes(packages, total, reserved) {
  if (!Number.isInteger(total) || total < 1 || total > packages.length) {
    throw new Error(
      'Shard count must be positive and not exceed workspace count'
    );
  }
  const shards = Array.from({ length: total }, (_, index) => ({
    packages: [],
    weight: reserved(index),
  }));
  const sorted = [...packages].sort(
    // Assign measured suites first so adding tests to a small estimated suite
    // cannot move measured workspaces between cache archives.
    (a, b) =>
      Number(isSmallEstimate(a)) - Number(isSmallEstimate(b)) ||
      b.weight - a.weight ||
      a.name.localeCompare(b.name)
  );
  for (const pkg of sorted) {
    const shard = shards.reduce((lightest, candidate) =>
      candidate.weight < lightest.weight ? candidate : lightest
    );
    shard.packages.push(pkg.name);
    shard.weight += pkg.weight;
  }
  return shards;
}

function planUnitShards(root, total) {
  const packages = discoverPackages(root);
  const snapshot = path.join(root, 'scripts/ci/test-shard-durations.json');
  if (!fs.existsSync(snapshot)) return planShards(packages, total);
  const durations = JSON.parse(fs.readFileSync(snapshot, 'utf8'));
  const weighted = packages.map(({ name, weight }) => ({
    name,
    estimated: durations[name] == null,
    weight:
      durations[name] ?? Math.max(1, Math.round(weight * SECONDS_PER_FILE)),
  }));
  const unmeasured = weighted
    .filter((pkg) => pkg.estimated && !isSmallEstimate(pkg))
    .map(({ name }) => name);
  const splits = SPLIT.map((names) =>
    weighted.filter(({ name }) => total > 1 && names.includes(name))
  );
  const whole = weighted.filter((pkg) => !splits.flat().includes(pkg));
  if (whole.length < total * LANES) return planShards(weighted, total);
  // Turbo does not start long tasks first, so one could run alone at the end of
  // a shard. Planning each runner's lanes keeps both busy until the end. Each
  // lane also runs this shard's part of its split workspaces.
  const partWeights = splits.map(
    (split) => split.reduce((sum, { weight }) => sum + weight, 0) / total
  );
  const lanes = planLanes(
    whole,
    total * LANES,
    (index) => partWeights[Math.floor(index / total)]
  );
  return Array.from({ length: total }, (_, index) => {
    const own = [lanes[index], lanes[index + total]];
    return {
      packages: own.flatMap((lane) => lane.packages),
      lanes: own.map((lane) => lane.packages),
      split: splits.map((split) => split.map(({ name }) => name)),
      part: `${index + 1}/${total}`,
      weight: Math.round(own.reduce((sum, lane) => sum + lane.weight, 0)),
      unmeasured,
    };
  });
}

function commandForShard(shards, index, coverage = false) {
  if (!Number.isInteger(index) || index < 0 || index >= shards.length) {
    throw new Error('Invalid shard index');
  }
  return testCommand(shards[index].packages, 2, coverage);
}

// One command per lane, each running its workspaces one after the other.
function commandsForLanes(shard, coverage = false) {
  return shard.lanes.map((packages) => testCommand(packages, 1, coverage));
}

function testCommand(packages, concurrency, coverage) {
  if (!packages.length) throw new Error('Empty test shard');
  return [
    'turbo:local',
    'run',
    'test',
    `--concurrency=${concurrency}`,
    ...packages.map((name) => `--filter=${name}`),
    '--filter=!@tuturuuu/tanstack-web',
    '--',
    '--maxWorkers=2',
    ...(coverage ? ['--coverage'] : []),
  ];
}

function commandForParts(names, part, coverage) {
  return [
    'turbo:local',
    'run',
    'test',
    '--concurrency=1',
    ...names.map((name) => `--filter=${name}`),
    '--',
    '--maxWorkers=2',
    `--shard=${part}`,
    ...(coverage
      ? [
          '--coverage',
          `--coverage.reportsDirectory=coverage/shard-${part.split('/')[0]}`,
        ]
      : []),
  ];
}

module.exports = {
  commandForParts,
  commandForShard,
  commandsForLanes,
  discoverPackages,
  planShards,
  planUnitShards,
  testWeight,
};
