import { isAbsolute } from 'node:path';
import { runResearch } from './commands';

// `ttr research` starts Bun in the trusted checkout and passes the caller's
// directory here, so relative path arguments keep their usual meaning.
const callerCwd = process.env.TTR_RESEARCH_CALLER_CWD;

process.exitCode = await runResearch(process.argv.slice(2), {
  cwd: callerCwd && isAbsolute(callerCwd) ? callerCwd : process.cwd(),
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  env: process.env,
  now: () => Date.now(),
});
