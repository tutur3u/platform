import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { version } from '../package.json';
import { compileAssets } from '../src/server/assets';
import { closedEngine } from './engine';
import { notices } from './notices';

if (!/^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/.test(version)) {
  throw new Error('Release versions must be numeric X.Y.Z');
}

const targets = {
  'lumen-darwin-arm64': 'bun-darwin-arm64',
  'lumen-linux-arm64': 'bun-linux-arm64',
  'lumen-linux-x64': 'bun-linux-x64-baseline',
  'lumen-windows-x64.exe': 'bun-windows-x64-baseline',
} as const;
const out = resolve(import.meta.dir, '../dist');
mkdirSync(out, { recursive: true });
const staging = mkdtempSync(join(out, '.build-'));
const destination = join(out, 'v' + version);

const source = resolve(import.meta.dir, '../src');
const program = (assets: string) => ({
  entrypoints: [join(source, 'cli.ts')],
  target: 'bun',
  minify: true,
  define: { LUMEN_STANDALONE: 'true', 'process.env.NODE_ENV': '"production"' },
  plugins: [{
    name: 'standalone',
    setup(build) {
      build.onResolve({ filter: /^\.\/server\/assets$/ }, () => ({ path: assets }));
      // Never resolve native addons from the user's working directory.
      build.onResolve({ filter: /^node-llama-cpp$/ }, () => ({ path: 'disabled', namespace: 'native' }));
      build.onLoad({ filter: /.*/, namespace: 'native' }, () => ({
        contents: 'throw new Error("Native embeddings require a source installation");', loader: 'js',
      }));
    },
  }],
} satisfies Bun.BuildConfig);

/** The files that go into the program itself. Bundled once without the interface, whose notices are part of it. */
async function programFiles() {
  const empty = join(staging, 'empty.js');
  writeFileSync(empty, 'export async function buildAssets() { return {}; }');
  const result = await Bun.build({ ...program(empty), metafile: true });
  if (!result.success) throw new AggregateError(result.logs, 'The program failed to build');
  return Object.keys(result.metafile!.inputs);
}

// Generate explicit file imports instead of bundling the compiler, source tree,
// or any files from the host's home directory with the executable.
async function bundleUI() {
  const files = await programFiles();
  const ui = await compileAssets(true, (seen) => files.push(...seen));
  ui['/assets/licences.txt'] = { body: notices(version, files, join(source, 'ui/styles.css')), type: 'text/plain; charset=utf-8' };
  for (const path of ['/', '/assets/app.js', '/assets/app.css', '/assets/worker.js', '/assets/pdf-worker.js', '/assets/pdf-frame.html', '/assets/lumen.svg']) {
    if (!ui[path]) throw new Error('Missing UI asset: ' + path);
  }
  const imports: string[] = [];
  const rows: string[] = [];
  for (const [path, { body, type }] of Object.entries(ui)) {
    const name = 'file' + imports.length;
    const file = join(staging, name + '.bin');
    if (!await Bun.write(file, body)) throw new Error('Empty UI asset: ' + path);
    imports.push(`import ${name} from ${JSON.stringify(file)} with { type: 'file' };`);
    rows.push(`${JSON.stringify(path)}: { body: Bun.file(${name}), type: ${JSON.stringify(type)} }`);
  }
  const entry = join(staging, 'assets.js');
  writeFileSync(entry, imports.join('\n') + '\nexport async function buildAssets() { return {' + rows.join(',') + '}; }');
  return entry;
}

/**
 * The Bun that the program for the Mac is made from: see engine.ts. It is deleted again as soon as the program is there.
 * On a Mac it is the one that runs this build. Any other system has it in Bun's cache, where Bun itself looks for it.
 */
function macEngine() {
  const mac = process.platform === 'darwin' && process.arch === 'arm64';
  const cache = process.env.BUN_INSTALL_CACHE_DIR ?? join(homedir(), '.bun/install/cache');
  const path = join(staging, 'bun');
  writeFileSync(path, closedEngine(readFileSync(mac ? process.execPath : join(cache, 'bun-darwin-aarch64-v' + Bun.version))), { mode: 0o600 });
  return path;
}

async function build() {
  const assets = await bundleUI();
  const release = join(staging, 'release');
  mkdirSync(release);
  for (const [name, target] of Object.entries(targets)) {
    const engine = name === 'lumen-darwin-arm64' ? macEngine() : undefined;
    const result = await Bun.build({
      ...program(assets),
      compile: {
        target, outfile: join(release, name),
        ...(engine && { executablePath: engine }),
        autoloadDotenv: false, autoloadBunfig: false,
        autoloadTsconfig: false, autoloadPackageJson: false,
      },
    });
    if (engine) rmSync(engine);
    if (!result.success) throw new AggregateError(result.logs, 'Build failed for ' + target);
    console.log('Built', name);
  }
  if (process.argv[2] === '--compile-only') {
    renameSync(release, join(out, 'preview'));
    return;
  }
  const installers = ['install.sh', 'install.ps1'];
  for (const file of installers) copyFileSync(join(import.meta.dir, file), join(release, file));
  writeFileSync(join(release, 'VERSION'), version + '\n');
  const sums: string[] = [];
  for (const file of [...Object.keys(targets), ...installers, 'VERSION']) {
    const hash = new Bun.CryptoHasher('sha256');
    for await (const chunk of Bun.file(join(release, file)).stream()) hash.update(chunk);
    sums.push(hash.digest('hex') + '  ' + file);
  }
  writeFileSync(join(release, 'SHA256SUMS'), sums.join('\n') + '\n');
  renameSync(release, destination);
  console.log('Unsigned files for signing in', destination);
}

try {
  await build();
} finally {
  rmSync(staging, { recursive: true, force: true });
}
