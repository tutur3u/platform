// One unsigned service per target for both native consumers.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { MIGRATIONS } from '../src/db/database';
import { contract, requireContract } from '../src/service-contract';
import { closedEngine } from './engine';
import { notices } from './notices';

const targets = {
  'lumen-darwin-arm64': 'bun-darwin-arm64',
  'lumen-linux-arm64': 'bun-linux-arm64',
  'lumen-linux-x64': 'bun-linux-x64-baseline',
  'lumen-windows-x64.exe': 'bun-windows-x64-baseline',
} as const;
const name = process.argv[2] as keyof typeof targets;
if (process.argv.length !== 3 || !Object.hasOwn(targets, name) || Bun.version !== '1.4.4') {
  throw new Error('Expected one supported service target and Bun 1.4.4');
}
const root = resolve(import.meta.dir, '..');
requireContract(contract, MIGRATIONS.length);
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const sourceCommit = git('rev-parse', '--verify', 'HEAD');
if (!/^[a-f0-9]{40}$/.test(sourceCommit) || git('status', '--porcelain', '--untracked-files=all', '--', '.')) {
  throw new Error('Expected a clean engine source checkout');
}
const out = join(root, 'dist', 'service');
mkdirSync(out, { recursive: true });
const final = join(out, name);
const manifest = final + '.json';
if (existsSync(final) || existsSync(manifest)) throw new Error('Refusing to overwrite an existing program');
const work = mkdtempSync(join(out, '.service-'));
const apple = name === 'lumen-darwin-arm64';
const program = (entry: string) => ({
  entrypoints: [entry], target: 'bun', minify: true,
  define: { LUMEN_STANDALONE: 'true', 'process.env.NODE_ENV': '"production"' },
  plugins: [{
    name: 'service',
    setup(build) {
      build.onResolve({ filter: /^node-llama-cpp$/ }, () => ({ path: 'disabled', namespace: 'native' }));
      build.onLoad({ filter: /.*/, namespace: 'native' }, () => ({
        contents: 'throw new Error("Native embeddings require a source installation");', loader: 'js',
      }));
    },
  }],
} satisfies Bun.BuildConfig);

try {
  const source = join(root, 'src', 'desktop-service.ts');
  const inventory = await Bun.build({ ...program(source), metafile: true });
  if (!inventory.success) throw new AggregateError(inventory.logs, 'Service inventory failed');
  const files = Object.keys(inventory.metafile!.inputs);
  if (files.some(file => /(?:^|[/\\])(?:server[/\\]assets|ui[/\\]main|cli)\.tsx?$/.test(file) && !file.includes('node_modules'))) {
    throw new Error('Unexpected UI or CLI entry');
  }
  const text = notices('service', files, join(root, 'src/ui/styles.css'));
  const licence = join(work, 'notices.bin');
  writeFileSync(licence, text + '\0');
  const entry = join(work, 'entry.ts');
  writeFileSync(entry, [
    "import { serviceMain, serviceFailure } from " + JSON.stringify(source) + ";",
    "import file from " + JSON.stringify(licence) + " with { type: 'file' };",
    "if (!Bun.file(file).size) throw new Error('Missing notices');",
    "await serviceMain().catch(serviceFailure);",
  ].join('\n'));
  let executablePath: string | undefined;
  if (apple) {
    if (process.platform !== 'darwin' || process.arch !== 'arm64') throw new Error('Use the native Apple silicon builder');
    executablePath = join(work, 'bun');
    writeFileSync(executablePath, closedEngine(readFileSync(process.execPath)), { mode: 0o600 });
  }
  const outfile = join(work, name);
  const result = await Bun.build({
    ...program(entry),
    compile: {
      target: targets[name], outfile, ...(executablePath && { executablePath }),
      autoloadDotenv: false, autoloadBunfig: false, autoloadTsconfig: false, autoloadPackageJson: false,
    },
  });
  if (!result.success) throw new AggregateError(result.logs, 'Service compile failed');
  const bytes = readFileSync(outfile);
  const title = 'Open-source notices for Lumen ';
  const at = bytes.indexOf(title);
  const end = bytes.indexOf(0, at);
  if (at < 0 || end <= at || bytes.includes(title, at + 1) ||
      !text.includes('='.repeat(78)) || bytes.toString('utf8', at, end) !== text) {
    throw new Error('Missing, duplicate or incomplete notices');
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const target = name.replace(/^lumen-/, '').replace(/\.exe$/, '');
  const record = { commit: sourceCommit, target, size: bytes.length, sha256, contract };
  writeFileSync(join(work, 'manifest.json'), JSON.stringify(record, null, 2) + '\n');
  renameSync(outfile, final);
  renameSync(join(work, 'manifest.json'), manifest);
  console.log(name, bytes.length, sha256, 'notices', end - at);
} finally {
  rmSync(work, { recursive: true, force: true });
}
