// Usage: licences.mjs APP. Runs the licence check of a release on the app of a
// trial, and names each licence text that the public 1.1.1 does not have.
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  globSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { OLDER } from '../desktop-stable/contract.mjs';
import { engine } from '../desktop-stable/engine.mjs';
import { sha256 } from '../desktop-stable/inspect.mjs';
import {
  blocksOf,
  checkApp,
  readApp,
} from '../desktop-stable/licence-check.mjs';

const [app, pages, lumen] = process.argv.slice(2);
/** New against 1.1.1, each with the folder that it was built from. */
const NEW = [
  ['three', '0.188.0', 'MIT', pages],
  ['@pixiv/three-vrm', '3.7.0', 'MIT', pages],
  ['@radix-ui/react-alert-dialog', '1.2.4', 'MIT', pages],
  ['entities', '8.1.0', 'BSD-2-Clause', lumen],
  ['htmlparser2', '12.0.0', 'MIT', lumen],
];
const folder = join(process.env.RUNNER_TEMP, 'public-app');
const zip = `${folder}.zip`;
const response = await fetch(
  'https://tuturuuu.com/desktop/download/1.1.1/Tuturuuu-macos-arm64.zip'
);
writeFileSync(zip, Buffer.from(await response.arrayBuffer()));
if (sha256(readFileSync(zip)) !== OLDER['1.1.1'].sha256)
  throw new Error('This is not the public 1.1.1');
mkdirSync(folder);
execFileSync('ditto', ['-x', '-k', zip, folder]);
const before = blocksOf(readApp(join(folder, 'Tuturuuu.app'), '').notices);
const facts = readApp(app, engine.sha256);
const now = blocksOf(facts.notices);
const texts = new Set(before.map(({ sum }) => sum));
const known = new Set(before.flatMap((block) => block.names));
console.log(`${before.length} texts in 1.1.1, ${now.length} here`);
for (const { names: here, sum } of now) {
  const fresh = here.filter((name) => !known.has(name));
  if (!texts.has(sum)) console.log(`NEW TEXT ${here.join(' | ')}`);
  else if (fresh.length)
    console.log(`same text, new name ${fresh.join(' | ')}`);
}
checkApp(facts);
console.log('PASS licences and library sources');

/** As the list of the app writes a text. */
const plain = (text) =>
  text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .trim();
let wrong = 0;
for (const [name, version, licence, from] of NEW) {
  const folder = globSync(
    [
      `node_modules/${name}`,
      `node_modules/**/node_modules/${name}`,
      `node_modules/.bun/*/node_modules/${name}`,
    ],
    { cwd: from }
  )
    .map((path) => join(from, path))
    .find((path) => {
      const file = join(path, 'package.json');
      return (
        existsSync(file) &&
        JSON.parse(readFileSync(file, 'utf8')).version === version
      );
    });
  const files = folder
    ? readdirSync(folder).filter((file) => /^licen[cs]e/iu.test(file))
    : [];
  const heading = `${name} ${version} (${licence})`;
  const block = now.find(({ names: all }) => all.includes(heading));
  const own = files
    .map((file) => plain(readFileSync(join(folder, file), 'utf8')))
    .find((text) => block && sha256(text) === block.sum);
  const right = own?.match(/^.*copyright.*$/imu)?.[0].trim();
  if (!own || !right) wrong += 1;
  console.log(
    `${own && right ? 'OK  ' : 'MISS'} ${heading}: ${own ? `exactly the package's own file, ${right}` : `files ${files.join(', ') || 'none'}, heading ${Boolean(block)}`}`
  );
}

/** Models and pictures for them, by name and by their first bytes. */
const MODEL =
  /\.(?:vrma?|glb|gltf|fbx|obj|mtl|bvh|ktx2?|basis|hdr|exr|dds|tga|blend|usd[az]?|pmx|stl|ply)$/iu;
const PICTURE = /\.(?:png|jpe?g|webp|avif|gif|svg|icns)$/iu;
const all = readdirSync(app, { recursive: true, withFileTypes: true })
  .filter((one) => one.isFile())
  .map((one) => join(one.parentPath, one.name));
const inArchives = [];
for (const path of all.filter((one) => one.endsWith('.asar'))) {
  const bytes = readFileSync(path);
  const header = JSON.parse(
    bytes.toString('utf8', 16, 16 + bytes.readUInt32LE(12))
  );
  const walk = (folder, at) => {
    for (const [name, one] of Object.entries(folder.files ?? {})) {
      if (one.files) walk(one, `${at}/${name}`);
      else inArchives.push(`${at}/${name}`);
    }
  };
  walk(header, path);
}
const names = [...all, ...inArchives];
console.log(
  `Searched ${all.length} files and ${inArchives.length} in archives`
);
const short = (path) => path.slice(app.length + 1);
for (const path of names.filter((one) => MODEL.test(one)))
  console.log(`MODEL ${short(path)}`);
// A binary glTF file, also VRM, starts with this, whatever its name is.
const mark = Buffer.from('676c544602000000', 'hex');
for (const path of all) {
  const bytes = readFileSync(path);
  for (
    let at = bytes.indexOf(mark);
    at !== -1;
    at = bytes.indexOf(mark, at + 1)
  )
    console.log(
      `MODEL BYTES ${short(path)} at ${at}, ${bytes.readUInt32LE(at + 8)} bytes`
    );
}
const folders = new Map();
for (const path of names.filter((one) => PICTURE.test(one))) {
  const folder = short(path).split('/').slice(0, -1).join('/');
  folders.set(folder, (folders.get(folder) ?? 0) + 1);
}
for (const [folder, count] of folders)
  console.log(`PICTURES ${count} in ${folder}`);
if (wrong) process.exit(1);
console.log('PASS texts of the packages');
