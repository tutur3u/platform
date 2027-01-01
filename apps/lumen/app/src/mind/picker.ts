import { LumenError } from '../errors';
import { encodedCommand, powershell } from '../desktop/windows-runtime';

/** `any` is folders and zips in one window. Only a Mac has such a window. `place` is one folder, to put something into. */
export type PickKind = 'any' | 'folder' | 'zip' | 'place';
export const TOGETHER = process.platform === 'darwin';
export type Picker = (kind: PickKind, prompt: string, button?: string) => Promise<string[] | null>;

const quoted = (text: string) => `"${text.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;

async function run(command: string[], input?: string) {
  let child: ReturnType<typeof Bun.spawn>;
  try {
    child = Bun.spawn(command, { stdin: input === undefined ? 'ignore' : new Blob([input]), stdout: 'pipe', stderr: 'pipe' });
  } catch {
    throw new LumenError('mind_no_picker');
  }
  const [output, errors, exit] = await Promise.all([
    new Response(child.stdout as ReadableStream).text(), new Response(child.stderr as ReadableStream).text(), child.exited,
  ]);
  return { output, errors, exit };
}
/** One path on each line. A space at the end of a line belongs to the name. */
export const lines = (text: string) => text.split(/\r?\n/).filter((line) => line.trim());

/**
 * Runs on a Mac with its own scripting. AppleScript can ask for files or for folders, but not for both at once.
 * It names no kinds of file: with only zips named, a folder that is open cannot be added, and in columns every chosen
 * folder is open. What is neither a folder nor a zip is refused afterwards, with its reason.
 */
export const TOGETHER_SCRIPT = `ObjC.import('AppKit');
function run([message, button]) {
  const app = $.NSApplication.sharedApplication;
  app.setActivationPolicy($.NSApplicationActivationPolicyAccessory);
  const panel = $.NSOpenPanel.openPanel;
  panel.canChooseDirectories = true;
  panel.canChooseFiles = true;
  panel.allowsMultipleSelection = true;
  panel.message = $(message);
  if (button) panel.prompt = $(button);
  app.activateIgnoringOtherApps(true);
  const chosen = [];
  if (panel.runModal == 1) for (let at = 0; at < panel.URLs.count; at += 1) chosen.push(ObjC.unwrap(panel.URLs.objectAtIndex(at).path));
  return JSON.stringify(chosen);
}
`;

async function pickTogether(prompt: string, button = '') {
  const { output, exit } = await run(['/usr/bin/osascript', '-l', 'JavaScript', '-', prompt, button], TOGETHER_SCRIPT);
  if (exit !== 0) return undefined;
  const chosen = JSON.parse(output) as string[];
  return chosen.length ? chosen : null;
}

/** The system's own chooser, so a path never has to be typed. Null when the user cancels. */
export const systemPicker: Picker = async (wanted, prompt, button) => {
  if (wanted === 'any' && TOGETHER) {
    const chosen = await pickTogether(prompt, button);
    if (chosen !== undefined) return chosen;
  }
  const kind = wanted === 'zip' ? 'zip' : 'folder';
  const one = wanted === 'place';
  if (process.platform === 'darwin') {
    const choose = kind === 'folder' ? 'choose folder' : 'choose file of type {"public.zip-archive", "zip"}';
    const { output, errors, exit } = await run(['/usr/bin/osascript', '-'], [
      'activate', one ? `set picked to {${choose} with prompt ${quoted(prompt)}}` : `set picked to ${choose} with prompt ${quoted(prompt)} with multiple selections allowed`,
      'set found to ""', 'repeat with item_ in picked', 'set found to found & POSIX path of item_ & linefeed', 'end repeat', 'return found', '',
    ].join('\n'));
    if (exit === 0) return lines(output);
    if (errors.includes('(-128)')) return null;
    throw new LumenError('mind_no_picker');
  }
  if (process.platform === 'win32') {
    const { output, exit } = await run([powershell(), '-STA', ...encodedCommand(windowsDialog(kind))]);
    if (exit !== 0) throw new LumenError('mind_no_picker');
    return output.trim() ? lines(output) : null;
  }
  const { output, exit } = await run(['zenity', '--file-selection', ...(one ? [] : ['--multiple', '--separator=\n']), `--title=${prompt}`,
    ...(kind === 'folder' ? ['--directory'] : ['--file-filter=*.zip'])]);
  if (exit === 1) return null;
  if (exit !== 0) throw new LumenError('mind_no_picker');
  return lines(output);
};

/** The window of Windows by .NET alone: no command, so PowerShell loads no module. One path per line. */
export function windowsDialog(kind: 'zip' | 'folder') {
  const dialog = kind === 'folder'
    ? ['$d = [System.Windows.Forms.FolderBrowserDialog]::new()', 'if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::WriteLine($d.SelectedPath) }']
    : ['$d = [System.Windows.Forms.OpenFileDialog]::new()', "$d.Filter = 'Zip|*.zip'", '$d.Multiselect = $true',
      'if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { foreach ($f in $d.FileNames) { [Console]::WriteLine($f) } }'];
  return [
    "$PSModuleAutoLoadingPreference = 'None'",
    "$ErrorActionPreference = 'Stop'",
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
    "[void][System.Reflection.Assembly]::Load('System.Windows.Forms, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089')",
    ...dialog,
  ].join('\n');
}
