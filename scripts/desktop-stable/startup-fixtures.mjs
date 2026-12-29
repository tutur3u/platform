// The Stable copy reads a marker asynchronously before it opens any store.
// Let the original startup promise settle, including failures caught by main.
const start = `export async function startAndWait() {
  let startup: Promise<void> | undefined;
  const ready = app.whenReady;
  Object.assign(app, {
    whenReady: () => ({
      then(begin: () => Promise<void>) {
        startup = ready().then(begin);
        return startup;
      },
    }),
  });
  try {
    await import('../src/main/main.ts');
    if (!startup) throw new Error('The app did not register its startup');
    await startup;
  } finally {
    app.whenReady = ready;
  }
}
`;

export function startupFixtures(app) {
  return {
    [`${app}/test/fake-electron.ts`]: [
      ['export const screen = {', start + '\nexport const screen = {'],
    ],
    [`${app}/test/main.test.ts`]: [
      [
        "import { seen, started } from './fake-electron.ts';",
        "import { app, seen, started, startAndWait } from './fake-electron.ts';\nimport { temporary } from './this-mac-help.ts';",
      ],
      [
        "  await import('../src/main/main.ts');",
        '  const folder = temporary(t);\n  Object.assign(app, { getPath: () => folder });\n  await startAndWait();',
      ],
    ],
    [`${app}/test/main-help.ts`]: [
      [
        "import { setTimeout as sleep } from 'node:timers/promises';",
        "import { writeFileSync } from 'node:fs';\nimport { join } from 'node:path';",
      ],
      [
        'import { app, safeStorage, seen }',
        'import { app, safeStorage, seen, startAndWait }',
      ],
      [
        "  await import('../src/main/main.ts');",
        `  // This profile has already agreed to open its planner in Stable.
  writeFileSync(join(folder, 'read-1.1'), 'ok\\n', { flag: 'wx', mode: 0o600 });
  await startAndWait();`,
      ],
      [
        '  await sleep(10);',
        '  await new Promise<void>((resolve) => setImmediate(resolve));',
      ],
    ],
  };
}
