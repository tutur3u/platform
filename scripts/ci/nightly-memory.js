const { execFile } = require('node:child_process');
const { readFile } = require('node:fs/promises');
const { promisify } = require('node:util');

const execute = promisify(execFile);
async function docker(...args) {
  const { stdout } = await execute('docker', args, { timeout: 3000 });
  return stdout.trim().split('\n').filter(Boolean);
}

function metrics(peak, events) {
  const result = {};
  for (const [key, value] of [
    ['peakBytes', peak.trim()],
    ['oom', /^oom (\d+)$/m.exec(events)?.[1]],
    ['oomKill', /^oom_kill (\d+)$/m.exec(events)?.[1]],
  ]) {
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))
      throw new Error('Missing memory counter');
    result[key] = Number(value);
  }
  return result;
}

async function snapshot(project) {
  const ids = new Set();
  for (const label of [
    'com.docker.compose.project',
    'com.supabase.cli.project',
  ]) {
    const matches = await docker(
      'ps',
      '-q',
      '--filter',
      `label=${label}=${project}`
    );
    for (const id of matches) if (/^[a-f0-9]{12}$/.test(id)) ids.add(id);
  }
  if (!ids.size) return;
  const rows = await docker(
    'inspect',
    '--format',
    '{{.Id}} {{.State.Pid}} {{.Name}}',
    ...ids
  );
  for (const row of rows) {
    const [id, pid, name] = row.split(' ');
    if (!/^[a-f0-9]{64}$/.test(id) || !/^[1-9]\d*$/.test(pid)) continue;
    try {
      const group = (await readFile(`/proc/${pid}/cgroup`, 'utf8')).trim();
      const relative = group.match(/^0::(\/[a-zA-Z0-9_./-]+)$/)?.[1];
      if (!relative?.includes(id) || relative.includes('..')) continue;
      const dir = '/sys/fs/cgroup' + relative;
      const values = metrics(
        await readFile(dir + '/memory.peak', 'utf8'),
        await readFile(dir + '/memory.events', 'utf8')
      );
      console.info('[nightly-memory]', {
        container: id.slice(0, 12),
        service: name.replace(/[^a-zA-Z0-9_-]/g, ''),
        ...values,
      });
    } catch {
      console.info('[nightly-memory] unavailable', id.slice(0, 12));
    }
  }
}

function monitor(project) {
  const since = String(Math.floor(Date.now() / 1000));
  let pending;
  function sample() {
    if (!pending)
      pending = snapshot(project)
        .catch(() => console.info('[nightly-memory] unavailable'))
        .finally(() => {
          pending = undefined;
        });
  }
  sample();
  const timer = setInterval(sample, 15_000);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await pending;
    // A killed container can disappear between samples.
    for (const label of [
      'com.docker.compose.project',
      'com.supabase.cli.project',
    ]) {
      try {
        const events = await docker(
          'events',
          '--since',
          since,
          '--until',
          String(Math.floor(Date.now() / 1000)),
          '--filter',
          'event=oom',
          '--filter',
          `label=${label}=${project}`,
          '--format',
          '{{.Actor.ID}}'
        );
        for (const id of events)
          if (/^[a-f0-9]{64}$/.test(id))
            console.info('[nightly-memory] OOM', id.slice(0, 12));
      } catch {
        console.info('[nightly-memory] event history unavailable');
      }
    }
  };
}

module.exports = { monitor, metrics };
