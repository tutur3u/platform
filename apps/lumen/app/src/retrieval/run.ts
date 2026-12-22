import { evaluate, parseSuite } from './benchmark';
import { fixtures } from './fixtures';
import { metadata } from './report';
import { methods } from './types';

// Emit reports only to stdout. Never load a Lumen project or a model provider.
const args = Bun.argv.slice(2);
const k = Number(args[0] ?? 3);
if (args.length > 2 || ![1, 3, 5, 10].includes(k)) throw new Error('Usage: bun src/retrieval/run.ts [1|3|5|10] [suite.json]');
async function load(filename: string) {
  const file = Bun.file(filename);
  if (file.size > 2_000_000) throw new Error('File exceeds 2 MB');
  return parseSuite(await file.json());
}
const suites = args[1] ? [await load(args[1])] : fixtures.map(parseSuite);
for (const suite of suites) {
  const results = Object.fromEntries(methods.map(m => [m, evaluate(suite, m, k)]));
  console.log(JSON.stringify({
    schema: 1, baseline: 'input order', vectors: false, k, suite, metadata: await metadata(suite), results,
  }));
}
