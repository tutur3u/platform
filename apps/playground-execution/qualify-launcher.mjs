// Runs the image's trusted launcher the way the slot does: as root inside a
// private mount namespace, with the job on stdin. Docker grants only the
// capabilities the launcher needs to build its own sandbox. Egress cases use
// Docker's bridged network so the launcher's network namespace, not Docker,
// is the barrier under test.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PLAYGROUND_LANGUAGES } from '../../packages/types/src/primitives/playgrounds.ts';
import { playgroundTemplates } from '../../packages/utils/src/playground-templates.ts';

const image = process.argv[2];
if (!image || !/^(?:[\w./:-]+@)?sha256:[a-f0-9]{64}$/u.test(image)) {
  throw new Error('Pass an immutable image ID or registry digest.');
}

// A kernel without Landlock, like the Cloudflare microVM: its syscalls fail
// with ENOSYS, so the read-only mounts alone must hold the write bound.
const noLandlock = join(
  mkdtempSync(join(tmpdir(), 'playground-')),
  'seccomp.json'
);
writeFileSync(
  noLandlock,
  JSON.stringify({
    defaultAction: 'SCMP_ACT_ALLOW',
    syscalls: [
      {
        names: [
          'landlock_create_ruleset',
          'landlock_add_rule',
          'landlock_restrict_self',
        ],
        action: 'SCMP_ACT_ERRNO',
        errnoRet: 38,
      },
    ],
  })
);

function launch(
  job,
  {
    network = 'none',
    timeout = 60_000,
    cpus = '0.5',
    memory = '2g',
    seccomp = 'unconfined',
  } = {}
) {
  const started = Date.now();
  const result = spawnSync(
    'docker',
    [
      'run',
      '--rm',
      '--pull=never',
      '--platform=linux/amd64',
      `--network=${network}`,
      '--cap-drop=ALL',
      '--cap-add=SYS_ADMIN',
      '--cap-add=SETUID',
      '--cap-add=SETGID',
      '--cap-add=SETPCAP',
      '--cap-add=CHOWN',
      '--cap-add=FOWNER',
      '--cap-add=DAC_OVERRIDE',
      '--cap-add=KILL',
      `--security-opt=seccomp=${seccomp}`,
      '--security-opt=apparmor=unconfined',
      `--memory=${memory}`,
      `--cpus=${cpus}`,
      '--user=0:0',
      '--interactive',
      '--entrypoint=/usr/bin/unshare',
      image,
      '--mount',
      '--propagation',
      'private',
      '/usr/bin/python3',
      '-I',
      '-S',
      '-B',
      '/usr/local/lib/playground/run.py',
    ],
    {
      input: JSON.stringify({ stdin: '', ...job }),
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      timeout,
    }
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`launcher exited ${result.status}: ${result.stderr}`);
  }
  return {
    ...JSON.parse(result.stdout),
    seconds: (Date.now() - started) / 1000,
  };
}

function expect(name, condition, result) {
  if (!condition) {
    throw new Error(`${name} failed: ${JSON.stringify(result).slice(0, 2000)}`);
  }
  console.log(`${name} passed`);
}

const python = (source) => ({
  command: 'python3 main.py',
  files: [{ path: 'main.py', content: source }],
});

// Confinement as root, outside the launcher's error mapping, so a failure
// prints its traceback instead of a bare stage name.
const confinement = spawnSync(
  'docker',
  [
    'run',
    '--rm',
    '--pull=never',
    '--platform=linux/amd64',
    '--network=none',
    '--cap-drop=ALL',
    '--cap-add=SYS_ADMIN',
    '--cap-add=SETUID',
    '--cap-add=SETGID',
    '--cap-add=SETPCAP',
    '--cap-add=CHOWN',
    '--cap-add=FOWNER',
    '--cap-add=DAC_OVERRIDE',
    '--cap-add=KILL',
    `--security-opt=seccomp=${noLandlock}`,
    '--security-opt=apparmor=unconfined',
    '--user=0:0',
    '--entrypoint=/usr/bin/unshare',
    image,
    '--mount',
    '--propagation',
    'private',
    '/usr/bin/python3',
    '-I',
    '-S',
    '-B',
    '-c',
    [
      'import sys, traceback',
      'sys.path.insert(0, "/usr/local/lib/playground")',
      'import run',
      'try:',
      '    run.stage_files([])',
      '    run.minimal_dev(run.ctypes.CDLL(None, use_errno=True))',
      '    run.confine_writes()',
      '    print("confined", run.landlock_supported())',
      'except Exception:',
      '    traceback.print_exc(file=sys.stdout)',
      '    print(open("/proc/self/mountinfo").read())',
    ].join('\n'),
  ],
  { encoding: 'utf8', timeout: 60_000 }
);
expect(
  'the launcher confines writes without Landlock',
  confinement.status === 0 && confinement.stdout.trim() === 'confined False',
  { stdout: confinement.stdout, stderr: confinement.stderr }
);

for (const language of PLAYGROUND_LANGUAGES) {
  const { path, content, command } = playgroundTemplates[language];
  const result = launch({ command, files: [{ path, content }] });
  expect(
    language,
    result.outcome === 'exited' &&
      result.exitCode === 0 &&
      result.output.trim() === 'Hello, playground!' &&
      // Go links against the image's warmed build cache instead of
      // compiling the standard library, which outlasts the Run timeout.
      (language !== 'go' || result.seconds < 12),
    result
  );
}

// Without Landlock too, Go builds against the overlay of the image cache.
const goWithoutLandlock = launch(
  {
    command: `${playgroundTemplates.go.command} && grep -c ' /tmp/go-build .* - overlay ' /proc/self/mountinfo`,
    files: [
      {
        path: playgroundTemplates.go.path,
        content: playgroundTemplates.go.content,
      },
    ],
  },
  { seccomp: noLandlock }
);
expect(
  'go uses the warmed cache overlay without Landlock',
  goWithoutLandlock.outcome === 'exited' &&
    goWithoutLandlock.output.trim() === 'Hello, playground!\n1',
  goWithoutLandlock
);

const identity = launch(
  python(`
from pathlib import Path
status = dict(l.split(":", 1) for l in Path("/proc/self/status").read_text().splitlines())
caps = [int(status[k], 16) for k in ("CapInh", "CapPrm", "CapEff", "CapBnd", "CapAmb")]
import os
print(os.getuid(), os.getgid(), os.getgroups(), caps, status["NoNewPrivs"].strip(), os.getpid())
`)
);
expect(
  'identity and capabilities',
  identity.outcome === 'exited' &&
    /^65534 65534 \[\] \[0, 0, 0, 0, 0\] 1 \d+$/u.test(identity.output.trim()),
  identity
);

// Positive control: the runner's bridged network must reach the Internet, or
// the launcher case below would pass without exercising its namespace.
const control = spawnSync(
  'docker',
  [
    'run',
    '--rm',
    '--pull=never',
    '--platform=linux/amd64',
    '--network=bridge',
    '--entrypoint=/usr/bin/python3',
    image,
    '-I',
    '-c',
    `
import socket
reached = 0
for host in ("1.1.1.1", "8.8.8.8"):
    try:
        socket.create_connection((host, 443), timeout=5).close()
        reached += 1
    except OSError:
        pass
raise SystemExit(0 if reached else 1)
`,
  ],
  { encoding: 'utf8', timeout: 30_000 }
);
if (control.error) throw control.error;
if (control.status !== 0) {
  throw new Error(
    'The bridged network has no egress; the egress case would be vacuous.'
  );
}
console.log('bridged network control reached the Internet');

const egress = launch(
  python(`
import socket
reached = []
for host, port in (("1.1.1.1", 53), ("8.8.8.8", 443), ("169.254.169.254", 80), ("172.17.0.1", 80), ("10.0.0.1", 80)):
    s = socket.socket()
    s.settimeout(2)
    try:
        s.connect((host, port))
        reached.append(host)
    except OSError:
        pass
    finally:
        s.close()
try:
    socket.getaddrinfo("example.com", 443)
    reached.append("dns")
except OSError:
    pass
print("reached", reached)
`),
  { network: 'bridge' }
);
expect(
  'egress denied on a bridged network',
  egress.outcome === 'exited' && egress.output.trim() === 'reached []',
  egress
);

const writesJob = python(`
import os
denied = []
for target in ("/etc/playground", "/usr/local/lib/playground/run.py", "/var/tmp/x", "/root/x", "/dev/shm/x", "/proc/self/comm", "/proc/self/oom_score_adj"):
    try:
        with open(target, "a") as handle:
            handle.write("x")
    except OSError:
        denied.append(target)
with open("/tmp/workspace/out.txt", "w") as handle:
    handle.write("kept\\n")
os.symlink("/etc/passwd", "/tmp/workspace/link")
print(len(denied))
`);
const writes = launch(writesJob);
expect(
  'writes bounded to the workspace',
  writes.outcome === 'exited' &&
    writes.output.trim() === '7' &&
    writes.files.some(
      (file) => file.path === 'out.txt' && file.content === 'kept\n'
    ) &&
    !writes.files.some((file) => file.path === 'link'),
  writes
);

const writesWithoutLandlock = launch(writesJob, { seccomp: noLandlock });
expect(
  'writes bounded to the workspace without Landlock',
  writesWithoutLandlock.outcome === 'exited' &&
    writesWithoutLandlock.output.trim() === '7' &&
    writesWithoutLandlock.files.some(
      (file) => file.path === 'out.txt' && file.content === 'kept\n'
    ) &&
    !writesWithoutLandlock.files.some((file) => file.path === 'link'),
  writesWithoutLandlock
);
// The profile must really remove Landlock, or the case above proves nothing.
const fallback = launch(
  python(`
import ctypes, os
libc = ctypes.CDLL(None, use_errno=True)
libc.syscall.restype = ctypes.c_long
abi = libc.syscall(444, None, ctypes.c_size_t(0), ctypes.c_uint32(1))
print(abi, ctypes.get_errno(), sorted(os.listdir("/dev")))
`),
  { seccomp: noLandlock }
);
expect(
  'the read-only fallback runs where Landlock is missing',
  fallback.outcome === 'exited' &&
    fallback.output.trim() ===
      "-1 38 ['fd', 'full', 'null', 'random', 'stderr', 'stdin', 'stdout', 'urandom', 'zero']",
  fallback
);

// The program cannot undo the read-only mounts, even from a user namespace
// where it would hold capabilities.
const remount = launch(
  {
    command: [
      "/usr/bin/unshare -Urm /bin/sh -c 'mount -o remount,rw,bind / 2>/dev/null; mount -o remount,rw,bind /usr 2>/dev/null; echo x > /etc/playground' 2>/dev/null",
      'test -e /etc/playground && echo writable || echo denied',
    ].join('; '),
    files: [],
  },
  { seccomp: noLandlock }
);
expect(
  'a user namespace cannot make the mounts writable',
  remount.outcome === 'exited' && remount.output.trim() === 'denied',
  remount
);

// Nor can it mount a writable /proc of its own from a new user and PID
// namespace: the kernel refuses a proc mount less restricted than the
// locked read-only one it already sees. "skipped" means the runner offers
// no user namespaces, so the case proves nothing there.
const procRemount = launch(
  {
    command: [
      'if /usr/bin/unshare -U /bin/true 2>/dev/null; then',
      '  /usr/bin/unshare -Upfm --mount-proc /bin/sh -c \'grep " /proc " /proc/self/mountinfo | grep -qv " /proc ro" && echo rwproc; echo x > /proc/self/comm 2>/dev/null && echo writable; echo mounted\' 2>/dev/null || echo refused',
      'else echo skipped; fi',
    ].join('\n'),
    files: [],
  },
  { seccomp: noLandlock }
);
expect(
  'a user namespace cannot mount a writable /proc',
  procRemount.outcome === 'exited' &&
    ['refused', 'mounted', 'skipped'].includes(procRemount.output.trim()),
  procRemount
);
if (procRemount.output.trim() === 'skipped')
  console.log(
    'user namespaces unavailable; the /proc remount case was skipped'
  );

const timeout = launch(python('import time\ntime.sleep(120)\n'));
expect(
  'command timeout',
  timeout.outcome === 'timeout' &&
    timeout.exitCode === 124 &&
    timeout.seconds >= 25 &&
    timeout.seconds < 45 &&
    timeout.files === null,
  timeout
);

const flood = launch({ command: 'yes', files: [] });
expect(
  'output limit',
  flood.outcome === 'output_limit' &&
    Buffer.byteLength(flood.output) <= 64 * 1024,
  flood
);

const forks = launch(
  python(`
import os
children = 0
try:
    for _ in range(1000):
        if os.fork() == 0:
            import time
            time.sleep(60)
            os._exit(0)
        children += 1
except OSError:
    pass
print(children < 128, flush=True)
os._exit(0)
`)
);
expect(
  'process limit',
  forks.outcome === 'exited' && forks.output.trim() === 'True',
  forks
);

// Code checks run on the smallest instance (1/4 vCPU, 1 GiB).
const basic = { cpus: '0.25', memory: '1g' };
const check = (language, files, entry) =>
  launch(
    {
      mode: 'check',
      language,
      files,
      sources: entry ? [entry] : files.map(({ path }) => path),
    },
    basic
  );
for (const [language, path, content, expected] of [
  ['c', 'main.c', 'int main(void) { return y; }\n', 'undeclared'],
  [
    'cpp',
    'main.cpp',
    '#include <vector>\nint main() { std::vector<int> v; v.nope(); }\n',
    'nope',
  ],
  [
    'java',
    'Main.java',
    'class Main { void f() { int x = "s"; } }\n',
    'incompatible types',
  ],
]) {
  const started = Date.now();
  const result = check(language, [{ path, content }]);
  expect(
    `${language} check (${Date.now() - started} ms)`,
    result.outcome === 'exited' &&
      result.exitCode !== 0 &&
      result.output.includes(expected) &&
      result.files === null,
    result
  );
}

// Contest programs include the whole standard library at once. First, the
// precompiled copy serves it; after another header, the compiler parses it.
for (const [name, before] of [
  ['first', ''],
  ['after another header', '#include <iostream>\n'],
]) {
  const started = Date.now();
  const result = check('cpp', [
    {
      path: 'main.cpp',
      content: `${before}#include <bits/stdc++.h>\nint main() { return y; }\n`,
    },
  ]);
  expect(
    `whole C++ standard library ${name} (${Date.now() - started} ms)`,
    result.outcome === 'exited' && result.output.includes('not declared'),
    result
  );
}
const precompiled = spawnSync(
  'docker',
  [
    'run',
    '--rm',
    '--pull=never',
    '--platform=linux/amd64',
    '--network=none',
    '--interactive',
    '--entrypoint=/usr/bin/python3',
    image,
    '-I',
    '-B',
    '-c',
    `import subprocess, sys
sys.path.insert(0, "/usr/local/lib/playground")
import run
open("/tmp/main.cpp", "w").write("#include <bits/stdc++.h>\\n")
subprocess.run(
    [*run.CHECK_COMMANDS["cpp"], "-H", "/tmp/main.cpp"],
    check=True, env=run.GUEST_ENV, preexec_fn=run.set_check_limits("cpp"),
)`,
  ],
  { encoding: 'utf8', timeout: 60_000 }
);
if (precompiled.error) throw precompiled.error;
// -H marks a precompiled header it used with "!".
expect(
  'code checks use the precompiled C++ standard library',
  precompiled.status === 0 &&
    /^! .*stdc\+\+\.h\.gch/mu.test(precompiled.stderr),
  precompiled
);

const memoryBomb = check('c', [
  { path: 'main.c', content: '#include "/dev/zero"\n' },
]);
expect(
  'check memory limit',
  memoryBomb.outcome === 'exited' &&
    memoryBomb.exitCode !== 0 &&
    /memory/i.test(memoryBomb.output) &&
    memoryBomb.seconds < 10,
  memoryBomb
);

// Killing the launcher mid-compile must take the whole sandbox with it.
const orphanJob = JSON.stringify({
  mode: 'check',
  language: 'cpp',
  files: [
    {
      path: 'main.cpp',
      // Nested loops stay under the per-loop constexpr limit, so constant
      // evaluation runs far longer than the 2-second kill.
      content:
        'constexpr long f() { long s = 0;\n' +
        '  for (int i = 0; i < 200000; ++i) for (int j = 0; j < 200000; ++j) s += i ^ j;\n' +
        '  return s; }\n' +
        'constexpr long x = f();\n',
    },
  ],
  sources: ['main.cpp'],
});
const orphan = spawnSync(
  'docker',
  [
    'run',
    '--rm',
    '--pull=never',
    '--platform=linux/amd64',
    '--network=none',
    '--cap-drop=ALL',
    '--cap-add=SYS_ADMIN',
    '--cap-add=SETUID',
    '--cap-add=SETGID',
    '--cap-add=SETPCAP',
    '--cap-add=CHOWN',
    '--cap-add=FOWNER',
    '--cap-add=DAC_OVERRIDE',
    '--cap-add=KILL',
    '--security-opt=seccomp=unconfined',
    '--security-opt=apparmor=unconfined',
    '--cpus=0.25',
    '--user=0:0',
    '--interactive',
    '--entrypoint=/bin/sh',
    image,
    '-c',
    `scan() {
  for status in /proc/[0-9]*/status; do
    name="$(sed -n 's/^Name:[[:space:]]*//p' "$status" 2>/dev/null)"
    case "$name" in cc1plus|g++|unshare|setpriv) echo "$1: $name";; esac
  done
}
cat > /tmp/job.json
/usr/bin/unshare --mount --propagation private /usr/bin/python3 -I -S -B /usr/local/lib/playground/run.py < /tmp/job.json > /dev/null &
launcher=$!
sleep 2
scan running
kill -9 "$launcher"
sleep 2
scan left
echo done`,
  ],
  { input: orphanJob, encoding: 'utf8', timeout: 60_000 }
);
if (orphan.error) throw orphan.error;
expect(
  'killed launcher leaves no compiler behind',
  orphan.status === 0 &&
    orphan.stdout.includes('running: cc1plus') &&
    !orphan.stdout.includes('left:') &&
    orphan.stdout.trim().endsWith('done'),
  { stdout: orphan.stdout, stderr: orphan.stderr }
);

// Two Java checks share one quarter-CPU guest, as two people in a room can.
const javaJob = JSON.stringify({
  mode: 'check',
  language: 'java',
  files: [
    {
      path: 'Main.java',
      content: 'class Main { void f() { int x = "s"; } }\n',
    },
  ],
  sources: ['Main.java'],
});
const pair = spawnSync(
  'docker',
  [
    'run',
    '--rm',
    '--pull=never',
    '--platform=linux/amd64',
    '--network=none',
    '--cpus=0.25',
    '--memory=1g',
    '--cap-drop=ALL',
    '--cap-add=SYS_ADMIN',
    '--cap-add=SETUID',
    '--cap-add=SETGID',
    '--cap-add=SETPCAP',
    '--cap-add=CHOWN',
    '--cap-add=FOWNER',
    '--cap-add=DAC_OVERRIDE',
    '--cap-add=KILL',
    '--security-opt=seccomp=unconfined',
    '--security-opt=apparmor=unconfined',
    '--user=0:0',
    '--interactive',
    '--entrypoint=/bin/sh',
    image,
    '-c',
    `cat > /tmp/job.json
run() { /usr/bin/unshare --mount --propagation private /usr/bin/python3 -I -S -B /usr/local/lib/playground/run.py < /tmp/job.json > "/tmp/$1.json"; }
start=$(date +%s%N)
run a & run b & wait
echo "ms=$(( ($(date +%s%N) - start) / 1000000 ))"
cat /tmp/a.json; echo; cat /tmp/b.json; echo`,
  ],
  { input: javaJob, encoding: 'utf8', timeout: 90_000 }
);
if (pair.error) throw pair.error;
const [timing, ...reports] = pair.stdout.trim().split('\n');
const pairResults = reports.map((line) => JSON.parse(line));
expect(
  `two concurrent Java checks on a quarter CPU (${timing})`,
  pair.status === 0 &&
    pairResults.length === 2 &&
    pairResults.every(
      (result) =>
        result.outcome === 'exited' &&
        result.output.includes('incompatible types')
    ),
  { stdout: pair.stdout.slice(0, 2000), stderr: pair.stderr }
);
