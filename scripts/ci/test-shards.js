const fs = require('node:fs');
const path = require('node:path');
const MEET_CORE = '@tuturuuu/meet-core';
// Turbo commands that run side by side on one runner.
const LANES = 2;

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
    // Assign measured suites first so adding tests to an estimated suite
    // cannot move measured workspaces between cache archives.
    (a, b) =>
      Number(Boolean(a.estimated)) - Number(Boolean(b.estimated)) ||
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
  const splitMeetCore =
    total > 1 &&
    total < packages.length &&
    packages.some(({ name }) => name === MEET_CORE);
  const meetPart = splitMeetCore
    ? (durations[MEET_CORE] ??
        2 * packages.find(({ name }) => name === MEET_CORE).weight) / total
    : 0;
  const weighted = packages
    .filter(({ name }) => !splitMeetCore || name !== MEET_CORE)
    .map(({ name, weight }) => ({
      name,
      estimated: durations[name] == null,
      weight: durations[name] ?? weight * 2,
    }));
  if (weighted.length < total * LANES)
    return planShards(weighted, total).map((shard, index) =>
      splitMeetCore ? { ...shard, meetCore: `${index + 1}/${total}` } : shard
    );
  // Turbo does not start long tasks first, so one could run alone at the end of
  // a shard. Planning each runner's lanes keeps both busy until the end. The
  // last lane of a shard also runs that shard's part of Meet Core.
  const lanes = planLanes(weighted, total * LANES, (index) =>
    index < total ? 0 : meetPart
  );
  return Array.from({ length: total }, (_, index) => {
    const own = [lanes[index], lanes[index + total]];
    return {
      packages: own.flatMap((lane) => lane.packages),
      lanes: own.map((lane) => lane.packages),
      weight: Math.round(own.reduce((sum, lane) => sum + lane.weight, 0)),
      ...(splitMeetCore && { meetCore: `${index + 1}/${total}` }),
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

function commandForMeetCore(shard, coverage) {
  return [
    'turbo:local',
    'run',
    'test',
    `--filter=${MEET_CORE}`,
    '--',
    '--maxWorkers=2',
    `--shard=${shard.meetCore}`,
    ...(coverage
      ? [
          '--coverage',
          `--coverage.reportsDirectory=coverage/shard-${shard.meetCore.split('/')[0]}`,
        ]
      : []),
  ];
}

module.exports = {
  commandForMeetCore,
  commandForShard,
  commandsForLanes,
  discoverPackages,
  planShards,
  planUnitShards,
  testWeight,
};
