import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const folder = join(process.argv[2], 'src/main');
const path = join(folder, 'main.ts');
const read = (file) => readFileSync(file, 'utf8');
let text = read(path);
function replace(before, after) {
  if (text.split(before).length !== 2)
    throw new Error('Unexpected desktop startup or storage adapter');
  text = text.replace(before, after);
}
replace(
  "import { app, dialog, Menu, net, safeStorage, screen, session } from 'electron';",
  "import { app, dialog, Menu, net, screen, session } from 'electron';"
);
replace(
  "habitsTable(app.getPath('userData'), safeStorage, kept,",
  "habitsTable(app.getPath('userData'), linuxKeychain, kept,"
);
replace('keychain: safeStorage,', 'keychain: linuxKeychain,');
if (text.includes('safeStorage') || text.split('linuxKeychain').length !== 3)
  throw new Error('Unexpected password store consumers');
const admission = "  if (!(await mayStart(app.getPath('userData'), text))) {";
const begin = text.indexOf('async function begin() {');
const preflight = text.indexOf('await allowStart(isPlain)', begin);
if (begin < 0 || preflight < begin || preflight >= text.indexOf(admission))
  throw new Error('Missing desktop preflight before password store access');
replace(
  admission,
  `  if (!(await secureStorage())) {
    app.quit();
    return;
  }
${admission}`
);
copyFileSync(
  new URL('./linux-password-store.ts.in', import.meta.url),
  join(folder, 'linux-password-store.ts')
);
const runtime = "import './runtime-env.ts';";
if (!text.startsWith(runtime))
  throw new Error('Missing Linux runtime preflight');
replace(
  runtime,
  `${runtime}
import { linuxKeychain, secureStorage } from './linux-password-store.ts';`
);
writeFileSync(path, text);

// Remove the unguarded constant. Any new caller must use the checked accessor.
const config = join(folder, 'config.ts');
const partition =
  "export const SESSION_PARTITION = 'persist:tuturuuu-desktop';";
if (read(config).split(partition).length !== 2)
  throw new Error('Unexpected sign-in partition');
writeFileSync(
  config,
  read(config).replace(
    partition,
    "export { sessionPartition } from './linux-session.ts';"
  )
);
copyFileSync(
  new URL('./linux-session.ts.in', import.meta.url),
  join(folder, 'linux-session.ts')
);
for (const name of [
  'account-person',
  'chat/account',
  'home/start',
  'libraries/start',
  'main',
  'notices/start',
  'notifications/start',
  'profile/website',
  'settings/profile',
  'sign-in-cookie',
  'web-page',
]) {
  const file = join(folder, name + '.ts');
  const source = read(file);
  const use =
    name === 'web-page'
      ? 'partition: SESSION_PARTITION,'
      : 'session.fromPartition(SESSION_PARTITION)';
  if (source.split('SESSION_PARTITION').length !== 3 || !source.includes(use))
    throw new Error('Unexpected desktop account access');
  writeFileSync(
    file,
    source
      .replace(use, use.replace('SESSION_PARTITION', 'sessionPartition()'))
      .replace('SESSION_PARTITION', 'sessionPartition')
  );
}

// Check the resulting Linux startup after both overlays have run.
const startup = read(path);
const expected = `async function begin() {
  if (!(await allowStart(isPlain))) {
    app.exit(1);
    return;
  }
  if (!(await secureStorage())) {
    app.quit();
    return;
  }
  ${admission.trim()}
    app.quit();
    return;
  }
  admitted = true;
  start();
}`;
if (
  !startup.includes(expected) ||
  startup.split('admitted = true;').length !== 2
)
  throw new Error('Unexpected Linux sign-in admission order');
