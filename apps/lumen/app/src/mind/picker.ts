import { LumenError } from '../errors';

export type Picker = (kind: 'folder' | 'zip', prompt: string) => Promise<string[] | null>;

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
const lines = (text: string) => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

/** The system's own chooser, so a path never has to be typed. Null when the user cancels. */
export const systemPicker: Picker = async (kind, prompt) => {
  if (process.platform === 'darwin') {
    const choose = kind === 'folder' ? 'choose folder' : 'choose file of type {"public.zip-archive", "zip"}';
    const { output, errors, exit } = await run(['/usr/bin/osascript', '-'], [
      'activate', `set picked to ${choose} with prompt ${quoted(prompt)} with multiple selections allowed`,
      'set found to ""', 'repeat with item_ in picked', 'set found to found & POSIX path of item_ & linefeed', 'end repeat', 'return found', '',
    ].join('\n'));
    if (exit === 0) return lines(output);
    if (errors.includes('(-128)')) return null;
    throw new LumenError('mind_no_picker');
  }
  if (process.platform === 'win32') {
    const dialog = kind === 'folder'
      ? '$d = New-Object System.Windows.Forms.FolderBrowserDialog; if ($d.ShowDialog() -eq "OK") { $d.SelectedPath }'
      : '$d = New-Object System.Windows.Forms.OpenFileDialog; $d.Filter = "Zip|*.zip"; $d.Multiselect = $true; if ($d.ShowDialog() -eq "OK") { $d.FileNames }';
    const { output, exit } = await run(['powershell.exe', '-NoProfile', '-STA', '-Command',
      `[Console]::OutputEncoding = [Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; ${dialog}`]);
    if (exit !== 0) throw new LumenError('mind_no_picker');
    return output.trim() ? lines(output) : null;
  }
  const { output, exit } = await run(['zenity', '--file-selection', '--multiple', '--separator=\n', `--title=${prompt}`,
    ...(kind === 'folder' ? ['--directory'] : ['--file-filter=*.zip'])]);
  if (exit === 1) return null;
  if (exit !== 0) throw new LumenError('mind_no_picker');
  return lines(output);
};
