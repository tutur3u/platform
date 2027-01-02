// Run from the staged desktop app after tsc, before packaging.
// Only the OS folder lookup is substituted. The runner is elevated, and
// the real helper must refuse it. The installed journey covers that check.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { resolve, win32 } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

test('Windows engine receives only the desktop environment', async () => {
  assert.equal(process.platform, 'win32');
  const moduleURL = (path) => pathToFileURL(resolve('dist/main', path)).href;
  const folders = moduleURL('system-folders.js');
  const windows = 'D:\\System Root';
  const folder = 'E:\\Desktop Profile\\Lumen';
  const temporary = win32.join(folder, 'tmp');
  let loaded = false;
  const hooks = registerHooks({
    load(url, context, nextLoad) {
      if (url !== folders) return nextLoad(url, context);
      loaded = true;
      return {
        format: 'module',
        shortCircuit: true,
        source:
          'export function windowsFolders() { return ' +
          JSON.stringify({ windows, local: 'E:\\Local' }) +
          '; }',
      };
    },
  });
  try {
    const { surroundings } = await import(moduleURL('lumen/engine.js'));
    assert.ok(loaded, 'Expected the staged Windows folder lookup');
    const expected = {
      LUMEN_HOME: win32.join(folder, 'data'),
      SYSTEMROOT: windows,
      WINDIR: windows,
      PATH: win32.join(windows, 'System32'),
      TEMP: temporary,
      TMP: temporary,
      HOME: folder,
      LUMEN_OFFLINE: '0',
      LUMEN_KEYCHAIN: 'off',
      USERPROFILE: folder,
      APPDATA: folder,
      LOCALAPPDATA: folder,
    };
    const names = [
      ...Object.keys(expected),
      'BUN_INSTALL',
      'BUN_INSTALL_CACHE_DIR',
      'BUN_OPTIONS',
      'BUN_INSPECT_PRELOAD',
      'BUN_BE_BUN',
      'NODE_OPTIONS',
      'NODE_EXTRA_CA_CERTS',
      'ELECTRON_RUN_AS_NODE',
      'HTTP_PROXY',
      'HTTPS_PROXY',
      'NO_PROXY',
      'ALL_PROXY',
      'FTP_PROXY',
      'NODE_USE_ENV_PROXY',
      'SSL_CERT_FILE',
      'LUMEN_TOKEN',
      'UNRELATED_NAME',
    ];
    for (const casing of ['upper', 'lower', 'mixed']) {
      // Separate maps avoid relying on duplicate case aliases on Windows.
      const given = {};
      for (const name of names) {
        const key =
          casing === 'upper'
            ? name
            : casing === 'lower'
              ? name.toLowerCase()
              : name[0] + name.slice(1).toLowerCase();
        given[key] = 'unexpected-' + key;
      }
      for (const offline of [false, true]) {
        const result = surroundings(
          { folder, keychain: false, offline },
          given
        );
        const allowed = { ...expected, LUMEN_OFFLINE: offline ? '1' : '0' };
        assert.deepEqual(
          Object.keys(result).sort(),
          Object.keys(allowed).sort(),
          casing
        );
        for (const [key, value] of Object.entries(allowed)) {
          // Avoid emitting any accidentally inherited values in the job log.
          assert.ok(
            result[key] === value,
            casing + ' unexpected value for ' + key
          );
        }
      }
    }
  } finally {
    hooks.deregister();
  }
});
