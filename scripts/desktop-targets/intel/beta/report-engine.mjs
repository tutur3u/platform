import {
  failureDetails,
  maskEngineLines,
} from '../../beta/engine-diagnostics.mjs';
import { checkResults } from './real-results.mjs';

export function reportEngine(run, log = console.log) {
  const print = (lines) => {
    for (const line of maskEngineLines(lines)) log('[engine] ' + line);
  };
  const summary = [];
  if (!run.error && run.status === 0) {
    try {
      checkResults(run.stdout, (line) => summary.push(line));
    } catch (error) {
      print([...failureDetails(run), error.message, ...summary]);
      throw new Error('Incomplete Intel engine test results');
    }
    print(summary);
    return;
  }
  print(failureDetails(run));
  throw new Error(
    run.error?.code === 'ETIMEDOUT'
      ? 'Intel engine tests timed out'
      : 'Intel engine tests failed'
  );
}
