const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const apps = path.resolve(__dirname, '../../apps');
const configs = fs
  .readdirSync(apps)
  .map((app) => path.join(apps, app, 'start-bridge.config.ts'))
  .filter((file) => fs.existsSync(file));

function typeScriptFiles(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs
    .readdirSync(directory)
    .filter((name) => name.endsWith('.ts'))
    .map((name) => path.join(directory, name));
}

// native-start-app.yaml checks the Worker with the app's tsconfig.json. Without
// vite/client there, a build value the app does not declare fails that check.
test('native apps declare the build values their Worker config reads', () => {
  assert.ok(configs.length > 0);
  let read = 0;
  for (const config of configs) {
    const app = path.dirname(config);
    const source = fs.readFileSync(config, 'utf8');
    const names = [
      ...source.matchAll(/import\.meta\.env\??\.(VITE_[A-Z0-9_]+)/g),
    ].map((match) => match[1]);
    read += names.length;
    const { compilerOptions } = JSON.parse(
      fs.readFileSync(path.join(app, 'tsconfig.json'), 'utf8')
    );
    if (compilerOptions?.types?.includes('vite/client')) continue;
    const declared = [
      config,
      path.join(app, 'global.d.ts'),
      ...typeScriptFiles(path.join(app, 'cloudflare')),
    ]
      .filter((file) => fs.existsSync(file))
      .flatMap((file) => [
        ...fs
          .readFileSync(file, 'utf8')
          .matchAll(/interface ImportMetaEnv \{([^}]*)\}/g),
      ])
      .map((match) => match[1])
      .join('\n');
    for (const name of names)
      assert.match(
        declared,
        new RegExp(`\\b${name}\\?: string;`),
        `${path.basename(app)} reads ${name} without declaring it`
      );
  }
  assert.ok(read > 0);
});
