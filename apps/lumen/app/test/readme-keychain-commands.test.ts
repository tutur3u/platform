// The README gives keychain commands to run by hand. None of them may print a key: no
// `security` command takes a flag that prints secret data (-d, -w, -g), the listing
// command is one line that can be copied as it is, and its filter keeps only entry
// names even when fed output that holds secret data. `secret-tool search`, which prints
// each entry's secret, appears only where the README says not to use it.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const readme = readFileSync(join(import.meta.dir, '..', 'README.md'), 'utf8');

/** Every `security` command in the README: code block lines and inline code. */
function securityCommands() {
  const lines = readme
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('security '));
  const inline = [...readme.matchAll(/`(security [^`]*)`/g)].map((match) => (match[1] ?? '').replace(/\s+/g, ' '));
  return [...lines, ...inline];
}

const LISTING = securityCommands().filter((command) => command.startsWith('security dump-keychain'));

// What `security dump-keychain -d` prints for two entries: attributes, then the secret.
const SAMPLE = [
  'keychain: "/Users/someone/Library/Keychains/login.keychain-db"',
  'version: 512',
  'class: "genp"',
  'attributes:',
  '    0x00000007 <blob>="com.tutur3u.lumen"',
  '    "acct"<blob>="0123456789abcdef:openai:fedcba9876543210"',
  '    "cdat"<timedate>=0x32303236313231313030303030305A00  "20261211000000Z\\000"',
  '    "svce"<blob>="com.tutur3u.lumen"',
  'data:',
  '"SYNTHETIC-LUMEN-SECRET"',
  'keychain: "/Users/someone/Library/Keychains/login.keychain-db"',
  'class: "genp"',
  'attributes:',
  '    "acct"<blob>="someone"',
  '    "svce"<blob>="another.service"',
  'data:',
  '"SYNTHETIC-OTHER-SECRET"',
  '',
].join('\n');

test('no documented security command takes a flag that prints secret data', () => {
  const commands = securityCommands();
  expect(commands.length).toBeGreaterThanOrEqual(3);
  for (const command of commands) {
    // Only the `security` part: later commands in a pipeline are filters.
    const flags = (command.split('|')[0] ?? '').split(/\s+/).filter((token) => /^-[A-Za-z]+$/.test(token));
    expect({ command, printing: flags.filter((flag) => /[dwg]/.test(flag.slice(1))) }).toEqual({
      command,
      printing: [],
    });
  }
});

test('the listing command is one copyable line that prints entry names and never a key', () => {
  const [listing] = LISTING;
  expect(LISTING).toHaveLength(1);
  expect(readme).toContain(`\n   ${listing}\n`);
  const filter = (listing ?? '').replace(/^security dump-keychain\s*\|/, '');
  expect(filter).not.toBe(listing);
  const run = Bun.spawnSync({ cmd: ['sh', '-c', filter], stdin: new TextEncoder().encode(SAMPLE) });
  const printed = run.stdout.toString();
  expect(run.exitCode).toBe(0);
  expect(printed).not.toContain('SYNTHETIC');
  expect(printed.trimEnd().split('\n')).toEqual([
    '    "acct"<blob>="0123456789abcdef:openai:fedcba9876543210"',
    '    "svce"<blob>="com.tutur3u.lumen"',
  ]);
});

test('secret-tool search is named only to say it must not be used', () => {
  const flat = readme.replace(/\s+/g, ' ');
  const uses = [...flat.matchAll(/secret-tool search/g)];
  expect(uses.length).toBeGreaterThanOrEqual(1);
  for (const use of uses) {
    expect(flat.slice(Math.max(0, (use.index ?? 0) - 40), use.index)).toContain('do not use');
  }
});
