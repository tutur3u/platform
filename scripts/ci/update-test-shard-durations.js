// Rewrites test-shard-durations.json from the logs of "Unit test shard" jobs:
//   node scripts/ci/update-test-shard-durations.js <job log>...
// Pass all shards of a few recent successful main runs. Values are seconds from
// the start of a workspace's tests until Turbo printed the finished task.
const fs = require('node:fs');
const path = require('node:path');

const file = path.join(__dirname, 'test-shard-durations.json');
const day = 24 * 60 * 60;

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)];
}

// Turbo prints a task's whole output when it ends, so the time of its group
// line is the end. Vitest names the start in UTC without a date. Jest and
// node:test print only how long the run took.
function readLog(text) {
  const found = new Map();
  // Only for tasks without a Vitest start: some run node:test before Vitest.
  const printed = new Map();
  let task;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\u001b\[[0-9;]*m/g, '');
    const group =
      /^\d{4}-\d\d-\d\dT(\d\d):(\d\d):(\d\d)\S* ##\[group\](\S+):test$/.exec(
        line.trimEnd()
      );
    if (group) {
      const [, h, m, s, name] = group;
      task = { name, end: h * 3600 + m * 60 + Number(s), parts: 1 };
      continue;
    }
    if (line.includes('##[endgroup]')) task = undefined;
    // Each shard runs one part of a split workspace: count the whole suite.
    const part = /--shard=\d+\/(\d+)/.exec(line);
    if (task && part) task.parts = Number(part[1]);
    const jest = /\sTime:\s+([\d.]+) s(?:,|$)/.exec(line.trimEnd());
    const node = /\sℹ duration_ms ([\d.]+)$/.exec(line.trimEnd());
    if (task && (jest || node)) {
      const seconds = jest ? Number(jest[1]) : node[1] / 1000;
      task.printed = (task.printed ?? 0) + seconds;
      printed.set(task.name, Math.round(task.printed) * task.parts);
    }
    const start = /\sStart at\s+(\d\d):(\d\d):(\d\d)\s*$/.exec(line);
    if (!task || !start || found.has(task.name)) continue;
    const began = start[1] * 3600 + start[2] * 60 + Number(start[3]);
    found.set(task.name, ((task.end - began + day) % day) * task.parts);
  }
  return new Map([...printed, ...found]);
}

function durations(logs, previous = {}) {
  const samples = new Map();
  for (const log of logs)
    for (const [name, seconds] of readLog(log))
      samples.set(name, [...(samples.get(name) ?? []), seconds]);
  const result = { ...previous };
  for (const [name, values] of samples)
    result[name] = Math.max(1, median(values));
  return Object.fromEntries(
    Object.entries(result).sort(([a], [b]) => (a < b ? -1 : 1))
  );
}

module.exports = { durations, readLog };

if (require.main === module) {
  const logs = process.argv.slice(2);
  if (!logs.length) throw new Error('Pass at least one job log');
  const { discoverPackages } = require('./test-shards.js');
  const names = new Set(
    discoverPackages(path.resolve(__dirname, '../..')).map(({ name }) => name)
  );
  const previous = JSON.parse(fs.readFileSync(file, 'utf8'));
  const next = durations(
    logs.map((log) => fs.readFileSync(log, 'utf8')),
    previous
  );
  const kept = Object.entries(next).filter(([name]) => names.has(name));
  fs.writeFileSync(
    file,
    JSON.stringify(Object.fromEntries(kept), null, 2) + '\n'
  );
}
