import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const OFF = 'NODE_DISABLE_COMPILE_CACHE\0';
const ON = 'NODE_COMPILE_CACHE'.padEnd(OFF.length, '\0');
const MESSAGE = 'Disabled by ';

function placesOf(text, program) {
  const places = [];
  for (let at = program.indexOf(text); at >= 0;) {
    places.push(at);
    at = program.indexOf(text, at + 1);
  }
  return places;
}

/**
 * Whoever starts the app with NODE_COMPILE_CACHE could make Node run compiled
 * code from a folder of their own, before our first line. Electron has no
 * switch for that. A second variable turns it off, and Node asks for that one
 * first. Here the second gets the name of the first, so setting it turns the
 * thing off as well.
 *
 * `alone` says how often the name stands by itself. It also ends a message, and
 * the linker for Linux keeps only that one text for both.
 */
export function withoutCompiledCode(program, alone) {
  const places = placesOf(OFF, program);
  const found = [
    placesOf(`\0${OFF}`, program).length,
    placesOf(`${MESSAGE}${OFF}`, program).length,
    places.length,
  ];
  if (found.join() !== [alone, 1, alone + 1].join())
    throw new Error(`Electron's program has changed: ${found.join()}`);
  const changed = Buffer.from(program);
  for (const at of places) changed.write(ON, at, 'latin1');
  return changed;
}

/** The packager calls this before it sets the switches and signs again. */
export default async function afterPack(context) {
  const { appOutDir, electronPlatformName, packager } = context;
  const isMac = electronPlatformName === 'darwin';
  if (electronPlatformName === 'win32') {
    const name = packager.appInfo.productFilename;
    if (!name || /[\\/:]/u.test(name))
      throw new Error('Invalid Windows product name');
    const file = join(appOutDir, name + '.exe');
    const bytes = await readFile(file);
    // The linker can share the suffix with the diagnostic message. Allow
    // only the two known layouts and require every occurrence to match.
    const alone = bytes.includes(`\0${OFF}`) ? 1 : 0;
    const patched = withoutCompiledCode(bytes, alone);
    if (patched.includes(OFF))
      throw new Error('Unexpected compile cache switch');
    await writeFile(file, patched);
    return;
  }
  const path = isMac
    ? join(
        appOutDir,
        `${packager.appInfo.productFilename}.app`,
        'Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework'
      )
    : join(appOutDir, packager.executableName);
  const program = await readFile(path);
  await writeFile(path, withoutCompiledCode(program, isMac ? 1 : 0));
}
