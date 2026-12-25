// Stands in for Tuturuuu in trials of the upgrade, and is never packed. It lies in ROOT/Applications of an invented Lumen
// folder, takes the handover from there, waits until Lumen is gone, copies the data, compares the copy, and writes what became of it.
import { cpSync, existsSync, lstatSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(process.execPath, '../../../../..');
const handover = join(root, 'upgrade/handover');
const result = join(handover, 'result.json');
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const files = (folder: string) => readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((name) => lstatSync(join(folder, name)).isFile()).sort();

if (existsSync(join(handover, 'from-lumen.json')) && !existsSync(result)) {
  const { form, id, data } = JSON.parse(readFileSync(join(handover, 'from-lumen.json'), 'utf8')) as { form: number; id: string; data: string };
  const own = lstatSync(data);
  if (form !== 1 || !own.isDirectory() || own.uid !== process.getuid!()) throw new Error('Not a handover of Lumen');
  const pid = join(data, 'lumen.pid');
  const running = () => existsSync(pid) && alive((JSON.parse(readFileSync(pid, 'utf8')) as { pid: number }).pid);
  for (const end = Date.now() + 120_000; running() && Date.now() < end;) await Bun.sleep(100);
  let state = 'failed', records = 0;
  if (!running()) {
    const copy = join(root, 'stand-in-data');
    cpSync(data, copy, { recursive: true, errorOnExist: true, force: false });
    const names = files(data);
    if (names.join('\n') === files(copy).join('\n') && names.every((name) => readFileSync(join(data, name)).equals(readFileSync(join(copy, name))))) [state, records] = ['copied', names.length];
  }
  writeFileSync(`${result}.new`, JSON.stringify({ form: 1, id, state, records, at: new Date().toISOString() }), { mode: 0o600, flag: 'wx' });
  renameSync(`${result}.new`, result);
}
