import { appendFile, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { auditBundle } from '../desktop-deployment/audit-bundle.mjs';
import { packMacosBundle } from '../desktop-deployment/macos-bundle.mjs';

// The build job has no credentials. The signing job accepts only this digest.
const [app, output] = process.argv.slice(2).map((path) => resolve(path));
if (!app || !output || !process.env.GITHUB_OUTPUT)
  throw new Error('An app, an output folder and a CI runner are required');
await auditBundle(app);
const { version } = JSON.parse(
  await readFile(join(app, 'Contents/Resources/app/package.json'), 'utf8')
);
const sha256 = await packMacosBundle(app, output);
await appendFile(
  process.env.GITHUB_OUTPUT,
  `sha256=${sha256}\nversion=${version}\n`
);
