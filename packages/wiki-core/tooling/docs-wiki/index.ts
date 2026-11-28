import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
} from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  chunkWikiImport,
  planWikiDirectoryImport,
  writeWikiExport,
} from '../../../sdk/src/cli/wiki-files';
import { parseWikiMarkdownFile } from '../../src/source/files';
import { extractWikiLinks } from '../../src/source/wikilinks';
import { ROOT_WORKSPACE_ID } from '../../../utils/src/constants';
import { readInventory, sha256, type Space, spaces } from './inventory';
import { generateSeed, type SeedFile, validateGraph } from './seed';

const { values } = parseArgs({
  options: {
    source: { type: 'string' },
    classification: { type: 'string' },
    output: { type: 'string' },
    'allow-unimported-link-text': { type: 'boolean' },
  },
});
const { source, classification, output } = values;
if (!source || !classification || !output)
  throw new Error(
    'Required arguments: --source SHA --classification FILE --output NEW_DIRECTORY'
  );
const root = fileURLToPath(new URL('../../../..', import.meta.url));

function git(...args: string[]) {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
  }).trim();
}

function inside(path: string, parent: string) {
  const offset = relative(parent, path);
  return !isAbsolute(offset) && offset !== '..' && !offset.startsWith('../');
}

const outputParent = realpathSync(dirname(resolve(output)));
const destination = join(outputParent, basename(resolve(output)));
const sharedRoot = dirname(
  git('rev-parse', '--path-format=absolute', '--git-common-dir')
);
if (inside(destination, root) || inside(destination, sharedRoot))
  throw new Error('Output must be outside the repository');

const inventory = readInventory(root, source, classification);
const allowPlainText = values['allow-unimported-link-text'] === true;
const seed = generateSeed(inventory, allowPlainText);

const staging = mkdtempSync(join(outputParent, '.docs-wiki-'));
chmodSync(staging, 0o700);
const checkedFiles: SeedFile[] = [];

async function writeSpace(space: Space) {
  const dir = join(staging, space);
  mkdirSync(dir, { mode: 0o700 });
  const files = seed.files
    .filter((file) => file.space === space)
    .sort(
      (a, b) =>
        a.path.split('/').length - b.path.split('/').length ||
        a.path.localeCompare(b.path, 'en')
    );
  const batches: { directory: string; files: number; requests: number }[] = [];
  for (let offset = 0; offset < files.length; offset += 200) {
    const batch = files.slice(offset, offset + 200);
    const suffix =
      files.length > 200
        ? `batch-${String(batches.length + 1).padStart(3, '0')}`
        : '';
    const batchDir = join(dir, suffix);
    await writeWikiExport(
      batchDir,
      batch.map(({ path, content }) => ({
        name: `${path}.md`,
        content,
      }))
    );
    const input = await planWikiDirectoryImport(batchDir);
    if (input.pages.length !== batch.length || input.dry_run !== true)
      throw new Error('Wiki CLI import plan did not match the staged batch');
    for (const file of batch) {
      const content = readFileSync(join(batchDir, `${file.path}.md`), 'utf8');
      if (sha256(content) !== file.hash)
        throw new Error('Staged file hash mismatch');
      checkedFiles.push({ ...file, content });
    }
    const requests = [...chunkWikiImport(input)].length;
    batches.push({
      directory: join(space, suffix),
      files: batch.length,
      requests,
    });
  }
  return {
    visibility: spaces[space],
    pages: files.filter((file) => file.sourcePath).length,
    navigationParents: files.filter((file) => !file.sourcePath).length,
    batches,
  };
}

const platform = await writeSpace('platform-docs');
const developer = await writeSpace('developer-docs');
validateGraph(checkedFiles);
const bySource = new Map(checkedFiles.map((file) => [file.sourcePath, file]));
const manifest = {
  sourceCommit: source,
  converterCommit: git('rev-parse', 'HEAD'),
  workspace: ROOT_WORKSPACE_ID,
  policy: 'ACK-CLASSIFY internal-only',
  allowUnimportedLinkText: allowPlainText,
  classificationBase: inventory.classificationBase,
  classificationSha256: inventory.classificationSha256,
  classificationPathsAbsentFromSource: inventory.absent,
  spaces: { 'platform-docs': platform, 'developer-docs': developer },
  aliases: Object.fromEntries(inventory.redirects),
  pages: [...inventory.pages.values()].map((page) => {
    const file = bySource.get(page.sourcePath);
    const blocked = seed.blocked.get(page.route);
    return {
      sourcePath: page.sourcePath,
      sourceSha256: page.hash,
      classification: page.classification,
      intendedSpace: page.space,
      destination: file ? `${file.space}:${file.path}` : undefined,
      markdownSha256: file?.hash,
      anchors: file && [...file.anchors],
      links:
        file &&
        extractWikiLinks(parseWikiMarkdownFile(file.content).body).map(
          ({ space, path, fragment }) => ({
            space,
            path,
            fragment,
          })
        ),
      position: file && page.position,
      status: file ? 'importable' : blocked ? 'blocked' : 'skipped',
      reasons: blocked ?? (page.reason ? [page.reason] : undefined),
      plainTextLinks: file && seed.degraded.get(page.route),
      assets: seed.assets.get(page.route),
    };
  }),
  emittedFiles: checkedFiles.map(({ space, path, hash, sourcePath }) => ({
    space,
    path,
    sha256: hash,
    navigationParent: !sourcePath,
  })),
};
writeFileSync(
  join(staging, 'manifest.json'),
  `${JSON.stringify(manifest, null, 2)}\n`,
  { mode: 0o600, flag: 'wx' }
);
mkdirSync(destination, { mode: 0o700 });
renameSync(staging, destination);
console.log(
  JSON.stringify(
    {
      sourceCommit: source,
      spaces: manifest.spaces,
      blocked: seed.blocked.size,
      skipped: manifest.pages.filter(({ status }) => status === 'skipped')
        .length,
      manifest: join(destination, 'manifest.json'),
    },
    null,
    2
  )
);
