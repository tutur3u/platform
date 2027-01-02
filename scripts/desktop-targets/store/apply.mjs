// Puts the system store in front of every account store and saved key of the
// staged app, on Windows and Linux. Each text on the left stands exactly once.
const ACCOUNT = 'src/main/active-account.ts';
const MAIN = 'src/main/main.ts';
const HERE =
  "import { admitStore, systemStore } from './system-store-here.ts';\n";

export function applyStore({ read, write, edit, template }) {
  write('src/main/system-store.ts', template('../store/system-store.ts'));
  write('src/main/system-store-here.ts', template('../store/here.ts.txt'));
  edit(
    ACCOUNT,
    [
      '  get partition(): string {\n',
      '  get partition(): string {\n    systemStore.require();\n',
    ],
    [
      'export const account = new ActiveAccount(SESSION_PARTITION, (partition) =>\n  session.fromPartition(partition)\n);',
      'export const account = new ActiveAccount(SESSION_PARTITION, (partition) => {\n  systemStore.require();\n  return session.fromPartition(partition);\n});',
    ]
  );
  write(
    ACCOUNT,
    "import { systemStore } from './system-store-here.ts';\n" + read(ACCOUNT)
  );
  edit(
    MAIN,
    ['net, safeStorage, screen', 'net, screen'],
    ['keychain: safeStorage });', 'keychain: systemStore.keychain });'],
    [
      '  if (!(await mayStart(',
      '  if (!(await admitStore())) {\n    app.quit();\n    return;\n  }\n  if (!(await mayStart(',
    ]
  );
  if (/\bsafeStorage\b/u.test(read(MAIN)))
    throw new Error('Something still uses the store without the guard');
  write(MAIN, HERE + read(MAIN));
}
