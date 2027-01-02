// A small app that calls the code of Lumen the way Lumen does.
import { lstat } from 'node:fs/promises';
import { browserCommand } from '../src/desktop/open';
import { systemPicker } from '../src/mind/picker';
import { showSaved } from '../src/samples/save';
import { installedProgram as find } from '../src/system-programs';

const [kind, target] = process.argv.slice(2);
const say = (value: object) => console.log(JSON.stringify({ kind, ...value }));
const wait = (command: string[]) =>
  Bun.spawn(command, {
    stdio: ['ignore', 'ignore', 'ignore'],
    windowsHide: true,
  }).exited;

if (kind === 'browser')
  say({ exit: await wait(browserCommand(target!, 'win32')) });
else if (kind === 'saved') {
  const { dev, ino } = await lstat(target!);
  let exit: number | undefined;
  await showSaved(
    { path: target!, id: `${dev}:${ino}` },
    async (command) => (exit = await wait(command)),
    'win32'
  );
  say({ exit });
} else if (kind === 'picker') {
  try {
    say({ chosen: await systemPicker('folder', 'Check') });
  } catch (error) {
    say({ error: String((error as { code?: string }).code ?? error) });
  }
} else if (kind === 'program') {
  const found = find('ffmpeg') ?? null;
  say({ found, exit: found ? await wait([found]) : null });
} else throw new Error(`unknown kind ${kind}`);
