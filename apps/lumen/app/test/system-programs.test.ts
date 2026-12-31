import { expect, test } from 'bun:test';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, win32 } from 'node:path';
import { browserCommand } from '../src/desktop/open';
import { powershell } from '../src/desktop/windows-runtime';
import { windowsDialog } from '../src/mind/picker';
import { showSaved } from '../src/samples/save';
import { installedProgram, isDrivePath, windowsFolder } from '../src/system-programs';

const windows = (PATH: string, files: string[], cwd = 'D:\\Work') =>
  (name: string) => installedProgram(name, { platform: 'win32', env: { PATH }, cwd, exists: (path) => files.includes(path) });

/** The script inside `-EncodedCommand`. */
const script = (command: string[]) => Buffer.from(command[command.indexOf('-EncodedCommand') + 1]!, 'base64').toString('utf16le');
/** Words of the form Verb-Noun, which PowerShell would look up as commands. */
const commands = (text: string) => text.match(/(?<![\w$.\[-])[A-Z][a-z]+-[A-Z][A-Za-z]+\b/g) ?? [];

test('the Windows folder is taken only from a full path with its drive', () => {
  expect(windowsFolder({ SystemRoot: 'E:\\Windows\\' })).toBe('E:\\Windows');
  expect(windowsFolder({ SYSTEMROOT: 'E:\\Win' })).toBe('E:\\Win');
  for (const SystemRoot of [undefined, '', 'Windows', 'C:Windows', '\\Windows', '/Windows', '\\\\server\\share\\Windows', '.\\Windows', 'C:\\Win"dows']) {
    expect(windowsFolder({ SystemRoot })).toBe('C:\\Windows');
  }
  expect(isDrivePath('C:\\')).toBe(true);
  expect(isDrivePath('C:/Tools')).toBe(false);
});

test('Windows programs are started by their full path', () => {
  expect(powershell()).toBe(win32.join(windowsFolder(), 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'));
  expect(browserCommand('C:\\Lumen\\open.html', 'win32')[0]).toBe(powershell());
});

test('a program is found only in folders named in full in PATH', () => {
  const lms = 'C:\\Program Files\\LM Studio\\lms.exe';
  expect(windows('"C:\\Program Files\\LM Studio"', [lms])('lms')).toBe(lms);
  expect(windows('C:\\Tools\\;C:\\Program Files\\LM Studio', ['C:\\Tools\\lms.exe', lms])('lms')).toBe('C:\\Tools\\lms.exe');
  expect(windows('C:\\', ['C:\\lms.exe'])('lms')).toBe('C:\\lms.exe');
  expect(installedProgram('lms', { platform: 'win32', env: { Path: 'C:\\Tools' }, cwd: 'D:\\', exists: (path) => path === 'C:\\Tools\\lms.exe' })).toBe('C:\\Tools\\lms.exe');
  // Entries that depend on the current drive or folder, and other computers, are passed over.
  for (const entry of ['', '.', '.\\bin', 'tools', 'C:tools', '\\tools', '/tools', '\\\\server\\share', '//server/share', 'D:\\Work', 'd:\\work\\']) {
    const found = ['lms.exe', 'bin\\lms.exe', 'tools\\lms.exe', 'C:tools\\lms.exe', '\\tools\\lms.exe', '/tools\\lms.exe',
      '\\\\server\\share\\lms.exe', '//server/share\\lms.exe', 'D:\\Work\\lms.exe', '.\\bin\\lms.exe', 'C:\\Tools\\lms.exe'];
    expect(windows(`${entry};"${entry}"`, found)('lms')).toBeNull();
  }
});

test('only the program itself counts, never a script of the same name', () => {
  expect(windows('C:\\Tools', ['C:\\Tools\\lms.cmd', 'C:\\Tools\\lms.bat', 'C:\\Tools\\lms'])('lms')).toBeNull();
  expect(windows('C:\\Tools', ['C:\\Tools\\lms.exe'])('lms.exe')).toBe('C:\\Tools\\lms.exe');
  for (const name of ['..\\lms', 'C:\\Tools\\lms', 'lms;calc', '']) expect(windows('C:\\Tools', ['C:\\Tools\\lms.exe'])(name)).toBeNull();
});

test('outside Windows a program is found as before', () => {
  if (process.platform === 'win32') return;
  for (const name of ['sh', 'no-such-program-here']) expect(installedProgram(name)).toBe(Bun.which(name) ?? null);
});

test('the browser page and the file windows of Windows use no PowerShell command', () => {
  const opened = script(browserCommand('C:\\Lumen\\open.html', 'win32'));
  for (const text of [opened, windowsDialog('folder'), windowsDialog('zip')]) {
    expect(text.split('\n')[0]).toBe("$PSModuleAutoLoadingPreference = 'None'");
    expect(commands(text)).toEqual([]);
  }
  expect(opened).toContain('UseShellExecute = $true');
  expect(opened).not.toContain('C:\\Lumen');
});

test('a saved folder is shown by the Explorer of Windows', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lumen-show-'));
  try {
    const { lstatSync } = await import('node:fs');
    const { dev, ino } = lstatSync(root);
    const run: string[][] = [];
    await showSaved({ path: root, id: `${dev}:${ino}` }, async (command) => { run.push(command); return 1; }, 'win32');
    expect(run).toEqual([[win32.join(windowsFolder(), 'explorer.exe'), `/select,${root}`]]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

if (process.platform === 'win32') {
  /** A small program that leaves a mark when it runs. */
  const marker = (folder: string, name: string) => {
    const source = join(folder, 'mark.ts');
    writeFileSync(source, `require('node:fs').writeFileSync(${JSON.stringify(join(folder, 'ran'))}, '')`);
    const built = Bun.spawnSync([process.execPath, 'build', '--compile', source, '--outfile', join(folder, name)], { stdout: 'ignore', stderr: 'ignore' });
    if (!built.success || !existsSync(join(folder, name))) throw new Error('could not prepare the test program');
  };

  test('a program in the current folder or a relative PATH entry is never chosen', () => {
    const folder = mkdtempSync(join(tmpdir(), 'lumen-programs-'));
    try {
      mkdirSync(join(folder, 'bin'));
      for (const name of ['lms.exe', 'ollama.exe', 'tesseract.exe', 'ffmpeg.exe', 'whisper-cli.exe']) {
        marker(folder, name);
        copyFileSync(join(folder, name), join(folder, 'bin', name));
      }
      const env = { PATH: `.;bin;${process.env.SystemRoot ?? 'C:\\Windows'}\\System32` };
      for (const name of ['lms', 'ollama', 'tesseract', 'ffmpeg', 'whisper-cli']) expect(installedProgram(name, { env, cwd: folder })).toBeNull();
      // Placed in a folder named in full, the same program is found.
      expect(installedProgram('lms', { env: { PATH: join(folder, 'bin') }, cwd: tmpdir() })).toBe(join(folder, 'bin', 'lms.exe'));
      expect(existsSync(join(folder, 'ran'))).toBe(false);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  test('a program named like Explorer or PowerShell in the current folder is never started', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'lumen-programs-'));
    try {
      marker(folder, 'explorer.exe');
      marker(folder, 'powershell.exe');
      const started = Bun.spawnSync([powershell(), '-NoProfile', '-NonInteractive', '-Command', 'exit 0'], { cwd: folder });
      expect(started.success).toBe(true);
      const shown = Bun.spawn([win32.join(windowsFolder(), 'explorer.exe'), `/select,${folder}`], { cwd: folder });
      await shown.exited;
      expect(existsSync(join(folder, 'ran'))).toBe(false);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
}
