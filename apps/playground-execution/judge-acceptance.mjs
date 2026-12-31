// Hosted acceptance of the staging judge Worker, run by the judge staging
// workflow. Real machines judge synthetic jobs from the staging queue, through
// the production coordinator, slot and launcher. It ends with service paused.
import { writeFileSync } from 'node:fs';

const [origin, reportPath] = process.argv.slice(2);
const secret = process.env.JUDGE_STAGING_SECRET ?? '';
if (
  !/^https:\/\/tuturuuu-learn-judge-staging\.[a-z0-9-]+\.workers\.dev$/u.test(
    origin ?? ''
  ) ||
  !reportPath ||
  secret.length < 32
) {
  throw new Error('Pass the staging origin, a report path and the secret');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function act(body) {
  let last;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const response = await fetch(new URL('/staging', origin), {
        method: 'POST',
        headers: { Authorization: `Bearer ${secret}` },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
      });
      if (response.status === 200) return await response.json();
      last = `HTTP ${response.status}`;
      if (response.status === 400) break;
    } catch (error) {
      last = error.name;
    }
    // Repeating an enqueue would only add another synthetic job.
    await sleep(2000 * (attempt + 1));
  }
  throw new Error(`Staging did not accept ${body.action}: ${last}`);
}

async function until(name, seconds, read) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > end) throw new Error(`${name} took over ${seconds} s`);
    await sleep(2000);
  }
}

const mode = (wanted, seconds = 180) =>
  until(`mode ${wanted}`, seconds, async () => {
    const status = await act({ action: 'status' });
    return status.mode === wanted && status;
  });
const ready = (seconds) =>
  until('ready', seconds, async () => {
    const status = await act({ action: 'status' });
    return status.mode === 'ready' && status.runner?.ready && status;
  });

const enqueue = async (payloads, loseReplies) =>
  (await act({ action: 'enqueue', payloads, loseReplies })).runIds;
const finished = (runIds, seconds = 180) =>
  until('jobs', seconds, async () => {
    const { runs } = await act({ action: 'read', runIds });
    return (
      runs.every(
        ({ status }) => status === 'succeeded' || status === 'failed'
      ) && runs
    );
  });
const judged = async (payloads, seconds, loseReplies) =>
  (await finished(await enqueue(payloads, loseReplies), seconds)).map(
    (run) => ({
      ...run,
      report: run.events.length ? JSON.parse(run.events.at(-1)) : null,
    })
  );

const job = (language, source, cases) => ({ language, source, cases });
const visible = (input, expected) => ({ input, expected, visible: true });
const hidden = (input, expected) => ({ input, expected, visible: false });
const reasons = ({ report }) => report?.results.map(({ reason }) => reason);
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

const ECHO = {
  python: 'print(input())\n',
  javascript:
    "console.log(require('node:fs').readFileSync(0, 'utf8').trim());\n",
};

const steps = {
  async 'right, wrong and failing programs in both languages'() {
    const runs = await judged([
      job('python', ECHO.python, [hidden('b', 'b'), visible('a', 'a')]),
      job('javascript', ECHO.javascript, [hidden('b', 'x'), visible('a', 'a')]),
      job('python', 'raise SystemExit(2)\n', [visible('a', 'a')]),
      job('javascript', 'throw new Error("no");\n', [visible('a', 'a')]),
    ]);
    return {
      passed:
        same(runs.map(reasons), [
          ['passed', 'passed'],
          ['wrong_answer', 'passed'],
          ['runtime_error'],
          ['runtime_error'],
        ]) &&
        runs.every(({ status }) => status === 'succeeded') &&
        runs[0].report.results[0].output === undefined,
      detail: runs.map(reasons),
    };
  },
  async 'a warning on standard error leaves a right answer right'() {
    const [run] = await judged([
      job('python', 'import warnings\nwarnings.warn("old")\nprint(input())\n', [
        visible('a', 'a'),
      ]),
    ]);
    return {
      passed:
        same(reasons(run), ['passed']) &&
        /old/u.test(run.report.results[0].stderr),
      detail: run.report,
    };
  },
  async 'text beyond ASCII and half a character are judged, not a fault'() {
    const cases = [visible('Tiếng Việt', 'Tiếng Việt'), hidden('\ud800', 'x')];
    const runs = await judged([
      job('python', ECHO.python, cases),
      job('javascript', ECHO.javascript, cases),
      job('python', '# \udc00\nprint(input())\n', cases),
    ]);
    const { faults, mode: now } = await act({ action: 'status' });
    return {
      passed:
        runs.every((run) => same(reasons(run), ['passed', 'wrong_answer'])) &&
        faults === 0 &&
        now === 'ready',
      detail: { reasons: runs.map(reasons), faults, mode: now },
    };
  },
  async 'ten slow cases each end at their own limit'() {
    const started = Date.now();
    const [run] = await judged(
      [
        job(
          'python',
          'import time\ntime.sleep(60)\n',
          Array(10).fill(visible('', ''))
        ),
      ],
      300
    );
    return {
      passed: same(reasons(run), Array(10).fill('time_limit')),
      detail: { seconds: Math.round((Date.now() - started) / 1000) },
    };
  },
  async 'too much memory ends the program and service goes on'() {
    const cases = [visible('', 'x')];
    const runs = await judged([
      job(
        'python',
        'x = []\nwhile True: x.append(bytearray(16 * 1024 * 1024))\n',
        cases
      ),
      job(
        'javascript',
        'const x = [];\nfor (;;) x.push(new Array(1e6).fill(0).map((_, i) => ({ i })));\n',
        cases
      ),
      job(
        'python',
        'import os, time\nfor _ in range(20):\n    if os.fork() == 0:\n        b = bytearray(900 * 1024 * 1024)\n        for i in range(0, len(b), 4096): b[i] = 1\n        time.sleep(30)\ntime.sleep(30)\n',
        cases
      ),
    ]);
    const [python, javascript, together] = runs;
    const [after] = await judged([
      job('python', ECHO.python, [visible('a', 'a')]),
    ]);
    return {
      passed:
        [python, javascript].every(
          (run) =>
            same(reasons(run), ['runtime_error']) &&
            /memory/iu.test(run.report.results[0].stderr)
        ) &&
        together.status === 'succeeded' &&
        same(reasons(after), ['passed']),
      detail: runs.map(({ report, status }) => ({
        status,
        reason: report?.results[0].reason,
        stderr: report?.results[0].stderr?.slice(-300),
      })),
    };
  },
  async 'nothing passes from case to case or job to job'() {
    const source = [
      'import glob',
      'seen = [open(p).read() for p in glob.glob("/tmp/**/left*", recursive=True)]',
      'for path in ("/tmp/left", "left"):',
      '    open(path, "w").write("seen")',
      'print(seen)',
    ].join('\n');
    const cases = Array(3).fill(visible('', '[]'));
    const runs = [
      ...(await judged([job('python', source, cases)])),
      ...(await judged([job('python', source, cases)])),
    ];
    return {
      passed: runs.every(({ report }) => report?.passed),
      detail: runs.map(reasons),
    };
  },
  async 'a program that refuses to end does not reach the next case'() {
    const source = [
      'import ctypes, os, time',
      'if input() == "stay":',
      '    ctypes.CDLL(None).prctl(1, 0, 0, 0, 0)',
      '    for _ in range(100):',
      '        if os.fork() == 0:',
      '            time.sleep(300)',
      '            os._exit(0)',
      '    while True: print("x" * 1000)',
      'print("next")',
    ].join('\n');
    const [run] = await judged([
      job('python', source, [visible('stay', 'next'), visible('go', 'next')]),
    ]);
    return {
      passed: same(reasons(run), ['output_limit', 'passed']),
      detail: { status: run.status, reasons: reasons(run) },
    };
  },
  async 'no network and no expected answer inside the machine'() {
    const source = [
      'import os, socket',
      'try:',
      '    socket.create_connection(("1.1.1.1", 443), 3); print("online")',
      'except OSError:',
      '    print("offline")',
      'blob = open("main.py").read() + str(dict(os.environ))',
      'print("EXPECT" + "ED-MARK" in blob)',
    ].join('\n');
    const [run] = await judged([
      job('python', source, [
        visible('', 'offline\nFalse'),
        hidden('', 'EXPECTED-MARK'),
      ]),
    ]);
    return {
      passed: same(reasons(run), ['passed', 'wrong_answer']),
      detail: run.report,
    };
  },
  async 'a repeated delivery is one result'() {
    const before = (await act({ action: 'status' })).starts;
    const [run] = await judged(
      [job('python', ECHO.python, [visible('a', 'a')])],
      180,
      2
    );
    const { starts } = await act({ action: 'status' });
    return {
      passed:
        run.status === 'succeeded' &&
        run.completions === 1 &&
        new Set(run.events).size === 1 &&
        starts - before === 1,
      detail: { ...run, report: undefined, events: run.events.length },
    };
  },
  async 'a restart in the middle fails the job and never repeats it'() {
    const [runId] = await enqueue([
      job('python', 'import time\ntime.sleep(8)\nprint(1)\n', [
        visible('', '1'),
        visible('', '1'),
      ]),
    ]);
    await until('the job to start', 60, async () => {
      const { runs } = await act({ action: 'read', runIds: [runId] });
      return runs[0].status === 'running';
    });
    await sleep(3000);
    const { starts } = await act({ action: 'status' });
    await act({ action: 'crash' });
    const [run] = await finished([runId]);
    const after = await until('no machine left', 120, async () => {
      const status = await act({ action: 'status' });
      return status.active === 0 && status;
    });
    return {
      passed:
        run.status === 'failed' &&
        run.events.length === 0 &&
        after.starts === starts,
      detail: { run, starts: [starts, after.starts] },
    };
  },
  async 'five at once'() {
    const started = Date.now();
    const runs = await judged(
      Array(5).fill(
        job('python', 'import time\ntime.sleep(8)\nprint(1)\n', [
          visible('', '1'),
        ])
      )
    );
    return {
      passed: runs.every(({ report }) => report?.passed),
      detail: { seconds: Math.round((Date.now() - started) / 1000) },
    };
  },
  'the daily limit fails jobs without a machine': () =>
    limited('day', 'daily_limit', 'starts', 'startsPerDay'),
  'the monthly limit fails jobs without a machine': () =>
    limited('month', 'monthly_limit', 'startsThisMonth', 'startsPerMonth'),
};

/** One start is left and three jobs arrive: one is judged, two are failed. */
async function limited(period, reached, used, limit) {
  await act({ action: 'starts-left', period, left: 1 });
  const runs = await judged(
    Array(3).fill(job('python', ECHO.python, [visible('a', 'a')]))
  );
  const status = await mode(reached);
  await until('not ready', 120, async () => {
    const { runner } = await act({ action: 'status' });
    return runner.ready === false;
  });
  await act({ action: 'starts-left', period, left: 100 });
  await ready(120);
  return {
    passed:
      same(runs.map((run) => run.status).sort(), [
        'failed',
        'failed',
        'succeeded',
      ]) && status[used] === status[limit],
    detail: { statuses: runs.map((run) => run.status), status },
  };
}

const report = { passed: false, steps: [] };
try {
  // An interrupted run can leave either limit reached.
  await act({ action: 'starts-left', period: 'day', left: 100 });
  await act({ action: 'starts-left', period: 'month', left: 100 });
  await act({ action: 'switch', enabled: true });
  // A first deploy may still be distributing the image.
  report.checked = await ready(600);
  for (const [name, step] of Object.entries(steps)) {
    const started = Date.now();
    let result;
    try {
      result = await step();
    } catch (error) {
      result = { passed: false, detail: error.message };
    }
    report.steps.push({ name, ms: Date.now() - started, ...result });
    console.log(`${result.passed ? 'passed' : 'FAILED'}: ${name}`);
  }
  report.passed = report.steps.every(({ passed }) => passed);
} catch (error) {
  report.failure = error.message;
} finally {
  try {
    await act({ action: 'switch', enabled: false });
    report.closed = await until('the runner to stop', 180, async () => {
      const status = await act({ action: 'status' });
      return (
        status.mode === 'paused' &&
        !status.open &&
        status.active === 0 &&
        status.runner?.ready === false &&
        status
      );
    });
  } catch (error) {
    report.passed = false;
    report.failure ??= error.message;
  }
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
}
if (!report.passed) process.exitCode = 1;
