const assert = require('node:assert/strict');
const fs = require('node:fs');
const { stripVTControlCharacters } = require('node:util');
const { reportRows } = require('../e2e-satellite-cohorts');

function assertMismatch(error) {
  const message = stripVTControlCharacters(error.message);
  const diagnostic = [message, error.stack, ...(error.log ?? [])].join('\n');
  assert.doesNotMatch(
    diagnostic,
    /(?:browser|page|context|target|connection|session|worker).*?(?:closed|crash|disconnect|terminated|exited)|ECONN|ERR_NETWORK|out of memory|SIGKILL|SIGTERM|test timeout|execution context was destroyed/i
  );
  // Playwright may prepend a custom assertion description.
  const details = message.split('Call log:')[0];
  const header = /^(?:Error: )?expect\(.*?\)\.(not\.)?(to\w+)\(/m.exec(details);
  assert.ok(header, 'Missing assertion header');
  const body = details.slice(header.index + header[0].length);
  const expected = /^(?:- )?Expected(?:[: ]|$)/m.test(body);
  const received = /^(?:\+ )?Received(?:[: ]|$)/m.test(body);
  if (expected && received) return;
  if (/^toBe(?:Truthy|Falsy|Defined|Undefined|Null|NaN)$/.test(header[2]))
    return assert.match(body, /^Received: .+/m);
  if (header[1] && header[2] === 'toBe')
    return assert.match(body, /^Expected: not .+/m);
  assert.ok(expected && header[0].includes('expect(locator)'));
  assert.match(body, /^Error: element\(s\) not found$/m);
}

function evaluateNightly(plan, report, code) {
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(report.errors, []);
  const rows = reportRows(plan).sort();
  assert.ok(rows.length, 'Empty nightly selection');
  assert.deepEqual(reportRows(report).sort(), rows);
  const counts = { expected: 0, unexpected: 0, flaky: 0, skipped: 0 };
  const failures = [];
  let executed = 0;
  function visit(suite) {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests) {
        assert.ok(Object.hasOwn(counts, test.status));
        counts[test.status]++;
        const last = test.results.at(-1);
        assert.ok(last, 'Missing test result');
        assert.ok(
          test.expectedStatus === 'skipped' ||
            test.results.some(
              (attempt) =>
                attempt.status !== 'skipped' || attempt.workerIndex >= 0
            ),
          'Unstarted test'
        );
        for (const result of test.results) {
          if (result.status === 'skipped') continue;
          assert.ok(['passed', 'failed'].includes(result.status));
          executed++;
          if (result.status === 'failed') {
            assert.ok(result.errors.length > 0);
            for (const error of result.errors) assertMismatch(error);
          }
        }
        if (test.status === 'unexpected') {
          assert.equal(last.status, 'failed');
          assert.equal(test.expectedStatus, 'passed');
          failures.push(`${spec.file}:${spec.line} ${spec.title}`);
        } else if (test.status === 'skipped') {
          assert.equal(last.status, 'skipped');
        } else {
          assert.equal(last.status, test.expectedStatus);
        }
      }
    }
    for (const child of suite.suites ?? []) visit(child);
  }
  for (const suite of report.suites) visit(suite);
  assert.ok(executed, 'No nightly tests executed');
  for (const [key, count] of Object.entries(counts))
    assert.equal(report.stats[key], count);
  assert.equal(code, failures.length ? 1 : 0);
  return failures;
}

// Only the test subprocess may return a report-only failure. Provisioning,
// discovery, signals, and all cleanup operations retain their own errors.
function nightlyRun(file, summary) {
  let complete = false;
  fs.rmSync(file, { force: true });
  return {
    wrap(run, list) {
      const plan = JSON.parse(list);
      return async (command, args, options) => {
        assert.equal(command, 'bunx');
        assert.deepEqual(args.slice(0, 2), ['playwright', 'test']);
        let code = 0;
        try {
          await run(command, args, options);
        } catch (error) {
          if (error.exitCode !== 1) throw error;
          code = 1;
        }
        const report = JSON.parse(fs.readFileSync(file, 'utf8'));
        const failures = evaluateNightly(plan, report, code);
        const lines = failures.map((name) =>
          name.replace(/[^a-zA-Z0-9 .:/_-]/g, ' ')
        );
        fs.appendFileSync(
          summary,
          [
            `Nightly assertion failures (report-only): ${lines.length}`,
            ...lines,
          ]
            .map((line) => line + '\n')
            .join('')
        );
        complete = true;
      };
    },
    finish() {
      assert.ok(complete, 'Nightly run did not produce a complete report');
    },
  };
}

module.exports = { evaluateNightly, nightlyRun };
