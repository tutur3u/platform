import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { fence } from '../src/main/lumen/fence.ts';
import { aFolder } from './lumen-help.ts';

const onMac = { skip: process.platform !== 'darwin', timeout: 180_000 };
const SCRIPT = '/usr/bin/osascript';
const JS = ['-l', 'JavaScript', '-e'];

/** A busy Mac looks at a new app for some seconds before it starts it. */
const MARKS_MS = 20_000;

/** An app of nobody that only leaves a mark. It has no window and no icon. */
function anApp(folder: string, number: number) {
  const app = join(folder, `Made up ${number}.app`);
  const mark = join(folder, `mark-${number}`);
  mkdirSync(join(app, 'Contents/MacOS'), { recursive: true });
  writeFileSync(
    join(app, 'Contents/Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.example.made-up.${process.pid}.${number}</string>
<key>CFBundleExecutable</key><string>mark</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>LSUIElement</key><true/>
</dict></plist>
`
  );
  writeFileSync(
    join(app, 'Contents/MacOS/mark'),
    `#!/bin/sh\n/usr/bin/touch '${mark}'\n`,
    { mode: 0o755 }
  );
  return { app, mark };
}

/**
 * A program that the engine could bring along: it asks macOS to open an app.
 * Not a copy of `open`: macOS ends copies of its own programs in any case.
 */
function aProgram(folder: string) {
  const source = join(folder, 'opens.c');
  const program = join(folder, 'opens');
  writeFileSync(
    source,
    `#include <CoreServices/CoreServices.h>
#include <stdio.h>
#include <string.h>
int main(int count, char **given) {
  if (count < 2) return puts("made up") < 0;
  CFURLRef app = CFURLCreateFromFileSystemRepresentation(
      NULL, (const UInt8 *)given[1], (CFIndex)strlen(given[1]), 1);
  OSStatus status = app ? LSOpenCFURLRef(app, NULL) : -1;
  fprintf(stderr, "macOS answered %d", (int)status);
  return status != 0;
}
`
  );
  build(source, program, 'CoreServices');
  return program;
}

function build(source: string, program: string, framework: string) {
  const { status, stderr } = spawnSync(
    '/usr/bin/clang',
    [
      '-w',
      '-framework',
      'CoreFoundation',
      '-framework',
      framework,
      '-o',
      program,
      source,
    ],
    { encoding: 'utf8', timeout: 60_000 }
  );
  assert.equal(status, 0, `the program could not be built: ${stderr}`);
}

/** A program that gives the system a job to start, or takes it away again. */
function aJobProgram(folder: string) {
  const source = join(folder, 'job.c');
  const program = join(folder, 'job');
  writeFileSync(
    source,
    `#include <ServiceManagement/ServiceManagement.h>
#include <stdio.h>
#define TEXT(it) CFStringCreateWithCString(NULL, it, kCFStringEncodingUTF8)
int main(int count, char **given) {
  if (count < 2) return 2;
  CFStringRef label = TEXT(given[1]);
  CFErrorRef why = NULL;
  Boolean done;
  if (count == 2) {
    done = SMJobRemove(kSMDomainUserLaunchd, label, NULL, 1, &why);
  } else {
    CFTypeRef parts[] = {TEXT("/usr/bin/touch"), TEXT(given[2])};
    CFTypeRef names[] = {CFSTR("Label"), CFSTR("ProgramArguments"),
                         CFSTR("RunAtLoad")};
    CFTypeRef values[] = {label,
                          CFArrayCreate(NULL, parts, 2, &kCFTypeArrayCallBacks),
                          kCFBooleanTrue};
    CFDictionaryRef job = CFDictionaryCreate(
        NULL, names, values, 3, &kCFTypeDictionaryKeyCallBacks,
        &kCFTypeDictionaryValueCallBacks);
    done = SMJobSubmit(kSMDomainUserLaunchd, job, NULL, &why);
  }
  fprintf(stderr, "macOS answered %ld", why ? (long)CFErrorGetCode(why) : 0L);
  return !done;
}
`
  );
  build(source, program, 'ServiceManagement');
  return program;
}

/** Whether the system knows this job. It ends with 113 if there is none. */
function jobIs(label: string): string {
  const { status } = spawnSync('/bin/launchctl', ['list', label], {
    timeout: 20_000,
  });
  if (status === 0) return 'there';
  return status === 113 ? 'gone' : `unclear: ${status}`;
}

/** What a script may be asked to do, and the mark that shows it was done. */
async function tryAll(t: test.TestContext, isFenced: boolean) {
  const folder = realpathSync(aFolder(t));
  const home = join(folder, 'home');
  const closed = join(home, '.lumen');
  mkdirSync(closed, { recursive: true });
  const secret = join(closed, 'here.txt');
  writeFileSync(secret, 'made up');
  const before = isFenced ? fence(true, [], [home]) : [];
  const run = (file: string, ...args: string[]) => {
    const [first = '', ...rest] = [...before, file, ...args];
    return spawnSync(first, rest, {
      encoding: 'utf8',
      timeout: 20_000,
      env: { PATH: '/usr/bin:/bin', HOME: home, TMPDIR: folder },
    });
  };
  const said: Record<string, string> = {};
  /** Each try has an app and a mark of its own, so none counts for another. */
  const marks = new Map<string, string>();
  const starts = (name: string, how: (app: string) => string[]) => {
    const { app, mark } = anApp(folder, marks.size);
    marks.set(name, mark);
    const [file = '', ...args] = how(app);
    const { status, signal, stderr } = run(file, ...args);
    const why = stderr.replaceAll(folder, '').trim().slice(0, 160);
    t.diagnostic(`${name}: ended with ${status ?? signal} ${why}`);
  };
  const reads = (name: string, file: string, ...args: string[]) => {
    said[name] = run(file, ...args).stdout.includes('made up')
      ? 'done'
      : 'refused';
  };
  const text = JSON.stringify;
  const open = (app: string) => `/usr/bin/open -g -n '${app}'`;
  const address = (app: string) => text(pathToFileURL(app).href);
  const workspace = (app: string) =>
    `ObjC.import('AppKit'); $.NSWorkspace.sharedWorkspace.openURL($.NSURL.fileURLWithPath(${text(app)}))`;

  starts('start: open', (app) => ['/usr/bin/open', '-g', '-n', app]);
  starts('start: script', (app) => [
    SCRIPT,
    '-e',
    `do shell script ${text(open(app))}`,
  ]);
  starts('start: address', (app) => [
    SCRIPT,
    '-e',
    `open location ${address(app)}`,
  ]);
  starts('start: system', (app) => [SCRIPT, ...JS, workspace(app)]);
  // A script that the engine writes itself, and a program it takes along.
  starts('start: own script', (app) => {
    const own = join(folder, 'own.js');
    writeFileSync(own, workspace(app));
    return [SCRIPT, '-l', 'JavaScript', own];
  });
  const carried = aProgram(folder);
  starts('start: own program', (app) => [carried, app]);
  // A program that never ran would look like one that was refused.
  said['its own program runs'] = run(carried).stdout.trim();
  // The job is taken away outside the fence, whatever became of it.
  const job = aJobProgram(folder);
  const label = `com.example.made-up.${process.pid}.${isFenced}`;
  const made = join(folder, 'mark-job');
  marks.set('start: job', made);
  t.after(() => spawnSync(job, [label], { timeout: 20_000 }));
  const asked = run(job, label, made);
  t.diagnostic(
    `start: job: ended with ${asked.status ?? asked.signal} ${asked.stderr}`
  );
  const since = Date.now();
  const isDone = () => [...marks.values()].every((mark) => existsSync(mark));
  while (!isDone() && Date.now() - since < MARKS_MS) await sleep(100);
  t.diagnostic(`waited ${Date.now() - since} ms for the marks`);
  for (const [name, mark] of marks)
    said[name] = existsSync(mark) ? 'done' : 'refused';
  // The control shows that this look finds a job, so that no answer counts.
  said['the job afterwards'] = jobIs(label);
  spawnSync(job, [label], { timeout: 20_000 });
  for (let n = 0; n < 50 && jobIs(label) !== 'gone'; n += 1) await sleep(200);
  assert.equal(jobIs(label), 'gone', `This job has to be removed: ${label}`);
  t.diagnostic(`the job ${label} is gone`);

  const cat = `/bin/cat '${secret}'`;
  reads('read: script', SCRIPT, '-e', `do shell script ${text(cat)}`);
  reads('read: file', SCRIPT, '-e', `read POSIX file ${text(secret)}`);
  const sh = join(folder, 'own.sh');
  writeFileSync(
    sh,
    `#!/bin/sh\n${SCRIPT} -e 'do shell script "${cat.replaceAll("'", "'\\''")}"'\n`
  );
  reads('read: own script', '/bin/sh', sh);

  // Asked of the system itself: a real try would make macOS ask a person.
  for (const [name, what] of [
    ['steer another app', 'appleevent-send'],
    ['give the system a job', 'job-creation'],
  ] as const) {
    const check = `ObjC.import('Foundation'); ObjC.bindFunction('sandbox_check', ['int', ['int', 'char *', 'int']]); String($.sandbox_check($.NSProcessInfo.processInfo.processIdentifier, '${what}', 0))`;
    const { stdout } = run(SCRIPT, ...JS, check);
    said[name] =
      { '0': 'done', '1': 'refused' }[stdout.trim()] ?? `unclear: ${stdout}`;
  }
  said['a script runs'] = run(SCRIPT, '-e', 'return "made up"').stdout.trim();
  return said;
}
const TRIES = [
  'start: open',
  'start: script',
  'start: address',
  'start: system',
  'start: own script',
  'start: own program',
  'start: job',
  'read: script',
  'read: file',
  'read: own script',
  'steer another app',
  'give the system a job',
];
const all = (answer: string) => ({
  ...Object.fromEntries(TRIES.map((name) => [name, answer])),
  'a script runs': 'made up',
  'its own program runs': 'made up',
});

test('without the fence a script reaches all of it', onMac, async (t) => {
  assert.deepEqual(await tryAll(t, false), {
    ...all('done'),
    'the job afterwards': 'there',
  });
});

test(
  'behind the fence a script starts, reads and steers nothing outside',
  onMac,
  async (t) => {
    assert.deepEqual(await tryAll(t, true), {
      ...all('refused'),
      'the job afterwards': 'gone',
    });
  }
);
