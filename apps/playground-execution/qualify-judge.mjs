// Runs the image's trusted launcher in judge mode the way a judge slot does:
// as root inside a private mount namespace, one test case per launch.
import { spawnSync } from 'node:child_process';

const image = process.argv[2];
if (!image || !/^(?:[\w./:-]+@)?sha256:[a-f0-9]{64}$/u.test(image)) {
  throw new Error('Pass an immutable image ID or registry digest.');
}

const LAUNCHER = [
  '/usr/bin/unshare',
  '--mount',
  '--propagation',
  'private',
  '/usr/bin/python3',
  '-I',
  '-S',
  '-B',
  '/usr/local/lib/playground/run.py',
];

function docker(entrypoint, args, input, memory = '4g') {
  const started = Date.now();
  const result = spawnSync(
    'docker',
    [
      'run',
      '--rm',
      '--pull=never',
      '--platform=linux/amd64',
      '--network=none',
      '--cap-drop=ALL',
      ...[
        'SYS_ADMIN',
        'SETUID',
        'SETGID',
        'SETPCAP',
        'CHOWN',
        'FOWNER',
        'DAC_OVERRIDE',
        'KILL',
      ].map((capability) => `--cap-add=${capability}`),
      '--security-opt=seccomp=unconfined',
      '--security-opt=apparmor=unconfined',
      `--memory=${memory}`,
      `--memory-swap=${memory}`,
      '--cpus=0.5',
      '--user=0:0',
      '--interactive',
      `--entrypoint=${entrypoint}`,
      image,
      ...args,
    ],
    { input, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 90_000 }
  );
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`launcher exited ${result.status}: ${result.stderr}`);
  return { stdout: result.stdout, seconds: (Date.now() - started) / 1000 };
}

function launch(language, source, { stdin = '', memory } = {}) {
  const { stdout, seconds } = docker(
    LAUNCHER[0],
    LAUNCHER.slice(1),
    JSON.stringify({ mode: 'judge', language, source, stdin }),
    memory
  );
  return { ...JSON.parse(stdout), seconds };
}

function expect(name, condition, result) {
  if (!condition)
    throw new Error(`${name} failed: ${JSON.stringify(result).slice(0, 2000)}`);
  console.log(`${name} passed`);
}

const programs = {
  python: {
    streams:
      'import sys\nprint(input()[::-1])\nprint("note", file=sys.stderr)\n',
    fails: 'raise SystemExit(3)\n',
    sleeps: 'import time\ntime.sleep(60)\n',
    floodsOut: 'while True: print("x" * 1000)\n',
    floodsErr:
      'import sys\nprint("answer", flush=True)\nwhile True: print("x" * 1000, file=sys.stderr)\n',
    hoards: 'x = []\nwhile True: x.append(bytearray(16 * 1024 * 1024))\n',
  },
  javascript: {
    streams:
      "const text = require('node:fs').readFileSync(0, 'utf8').trim();\nconsole.log([...text].reverse().join(''));\nconsole.error('note');\n",
    fails: 'process.exit(3);\n',
    sleeps: 'setTimeout(() => {}, 60_000);\n',
    floodsOut:
      "const fs = require('node:fs');\nfor (;;) fs.writeSync(1, 'x'.repeat(1000));\n",
    floodsErr:
      "const fs = require('node:fs');\nfs.writeSync(1, 'answer');\nfor (;;) fs.writeSync(2, 'x'.repeat(1000));\n",
    hoards:
      'const x = [];\nfor (;;) x.push(new Array(1e6).fill(0).map((_, i) => ({ i })));\n',
  },
};

for (const [language, program] of Object.entries(programs)) {
  const streams = launch(language, program.streams, { stdin: 'dlrow\n' });
  expect(
    `${language}: separate streams and stdin`,
    streams.outcome === 'exited' &&
      streams.exitCode === 0 &&
      streams.stdout === 'world\n' &&
      streams.stderr === 'note\n' &&
      Number.isInteger(streams.durationMs) &&
      !('files' in streams),
    streams
  );
  const fails = launch(language, program.fails);
  expect(
    `${language}: exit code`,
    fails.outcome === 'exited' && fails.exitCode === 3,
    fails
  );
  const sleeps = launch(language, program.sleeps);
  expect(
    `${language}: ten seconds per case`,
    sleeps.outcome === 'timeout' &&
      sleeps.durationMs >= 10_000 &&
      sleeps.seconds < 18,
    sleeps
  );
  for (const [stream, source] of [
    ['stdout', program.floodsOut],
    ['stderr', program.floodsErr],
  ]) {
    const flood = launch(language, source);
    expect(
      `${language}: ${stream} limit`,
      flood.outcome === 'output_limit' && flood[stream].length === 16 * 1024,
      { ...flood, [stream]: flood[stream].length }
    );
  }
  const hoards = launch(language, program.hoards);
  expect(
    `${language}: memory limit names its cause`,
    hoards.outcome === 'exited' &&
      hoards.exitCode !== 0 &&
      /memory/iu.test(hoards.stderr),
    hoards
  );
}

const identity = launch(
  'python',
  `
import os, socket
from pathlib import Path
status = dict(l.split(":", 1) for l in Path("/proc/self/status").read_text().splitlines())
print(os.getuid(), [int(status[k], 16) for k in ("CapPrm", "CapEff", "CapBnd")], status["NoNewPrivs"].strip())
print(sorted(os.listdir(".")))
print(Path("/proc/self/oom_score_adj").read_text().strip())
try:
    Path("/proc/self/oom_score_adj").write_text("0")
    print("lowered")
except OSError:
    print("kept")
try:
    socket.create_connection(("1.1.1.1", 80), 1)
    print("online")
except OSError:
    print("offline")
`
);
expect(
  'identity, workspace, kill order and network',
  identity.stdout === "65534 [0, 0, 0] 1\n['main.py']\n1000\nkept\noffline\n",
  identity
);

// Many processes, each under its own limit, exhaust the machine together. The
// kernel must end the program, and the launcher must live to report it.
const together = launch(
  'python',
  `
import os, time
for _ in range(12):
    if os.fork() == 0:
        block = bytearray(700 * 1024 * 1024)
        for i in range(0, len(block), 4096):
            block[i] = 1
        time.sleep(30)
        os._exit(0)
time.sleep(30)
`,
  { memory: '2g' }
);
expect(
  'the launcher outlives a machine without memory',
  together.outcome === 'timeout' || together.outcome === 'exited',
  together
);

for (const [name, job] of [
  ['unknown language', { language: 'ruby', source: 'x', stdin: '' }],
  ['a command', { language: 'python', source: 'x', stdin: '', command: 'id' }],
  ['no source', { language: 'python', source: '', stdin: '' }],
  ['a list as language', { language: ['python'], source: 'x', stdin: '' }],
]) {
  const refused = JSON.parse(
    docker(
      LAUNCHER[0],
      LAUNCHER.slice(1),
      JSON.stringify({ mode: 'judge', ...job })
    ).stdout
  );
  expect(
    `refuses ${name}`,
    refused.outcome === 'sandbox_failed' &&
      refused.output === 'sandbox_failed: input\n',
    refused
  );
}

// Counts the programs alive in the machine, seen from outside the sandbox.
const COUNT_LEFT =
  "grep -ls '^Uid:[[:space:]]*65534' /proc/[0-9]*/status | wc -l";

// Ending `unshare` alone leaves such a program running, and the count sees it.
// Without this result, a count of 0 below would prove nothing.
const control = docker(
  '/bin/sh',
  [
    '-c',
    `/usr/bin/unshare --pid --fork --kill-child /usr/bin/setpriv --reuid 65534 \
--regid 65534 --clear-groups /usr/bin/python3 -I -S -c \
'import ctypes, time; ctypes.CDLL(None).prctl(1, 0, 0, 0, 0); time.sleep(60)' &
sleep 5; kill -9 $!; sleep 1
${COUNT_LEFT}`,
  ],
  ''
);
expect(
  'the count finds a program that outlives unshare',
  control.stdout.trim() === '1',
  control
);

/**
 * Several cases in one machine, one after the other, as in a slot. `left`
 * is what COUNT_LEFT finds after each launch.
 */
function sequence(sources) {
  const jobs = sources.map(
    (source) =>
      `${JSON.stringify({ mode: 'judge', language: 'python', source, stdin: '' })}\n`
  );
  const lines = docker(
    '/bin/sh',
    [
      '-c',
      `while read -r job; do
printf '%s' "$job" | ${LAUNCHER.join(' ')}; echo
${COUNT_LEFT}
done`,
    ],
    jobs.join('')
  )
    .stdout.trim()
    .split('\n');
  return sources.map((_, index) => ({
    ...JSON.parse(lines[index * 2]),
    left: Number(lines[index * 2 + 1]),
  }));
}

const [first, second] = sequence([
  `
import os
for path in ("/tmp/left", "left", "/dev/shm/left", "/var/tmp/left"):
    try:
        open(path, "w").write("input of case one")
    except OSError:
        pass
if os.fork() == 0:
    os.setsid()
    import time
    time.sleep(60)
print("saved")
`,
  `
import os, subprocess
found = []
for root, _, names in os.walk("/"):
    if root.startswith(("/proc", "/sys")):
        continue
    found += [os.path.join(root, n) for n in names if n == "left"]
print(found, len([p for p in os.listdir("/proc") if p.isdigit()]))
`,
]);
expect(
  'nothing is left for the next case',
  first.stdout.startsWith('saved') &&
    second.stdout === '[] 1\n' &&
    first.left === 0 &&
    second.left === 0,
  { first, second }
);

// The first process gives up the signal that ends it with its parent, starts
// many others and then has to be ended by the launcher.
for (const [outcome, ending] of [
  ['output_limit', 'while True: print("x" * 1000)'],
  ['timeout', 'time.sleep(300)'],
]) {
  const [stays, next] = sequence([
    `
import ctypes, os, time
assert ctypes.CDLL(None).prctl(1, 0, 0, 0, 0) == 0
for _ in range(100):
    if os.fork() == 0:
        time.sleep(300)
        os._exit(0)
${ending}
`,
    'print("next")\n',
  ]);
  expect(
    `no program outlives its case: ${outcome}`,
    stays.outcome === outcome &&
      stays.left === 0 &&
      next.outcome === 'exited' &&
      next.stdout === 'next\n',
    { ...stays, stdout: stays.stdout?.length, next }
  );
}
