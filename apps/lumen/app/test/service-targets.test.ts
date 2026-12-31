import { expect, test } from 'bun:test';
import { closedEngine } from '../release/engine';
import { intelEngine } from '../release/intel';
import { runtimeFor, targets } from '../release/service-targets';

test('each Mac uses only the native, pinned runtime', () => {
  expect(targets['lumen-darwin-arm64']).toBe('bun-darwin-arm64');
  expect(targets['lumen-darwin-x64']).toBe('bun-darwin-x64-baseline');
  expect(runtimeFor('lumen-darwin-arm64', 'darwin', 'arm64')).toBe(closedEngine);
  expect(runtimeFor('lumen-darwin-x64', 'darwin', 'x64')).toBe(intelEngine);
  expect(() => runtimeFor('lumen-darwin-arm64', 'darwin', 'x64')).toThrow();
  expect(() => runtimeFor('lumen-darwin-x64', 'darwin', 'arm64')).toThrow();
  expect(() => runtimeFor('lumen-darwin-x64', 'linux', 'x64')).toThrow();
  expect(() => intelEngine(Buffer.from('another runtime'))).toThrow();
});

test('non-Mac compilers use their original target without a Mac executable', () => {
  expect(targets['lumen-linux-x64']).toBe('bun-linux-x64-baseline');
  expect(targets['lumen-linux-arm64']).toBe('bun-linux-arm64');
  expect(targets['lumen-windows-x64.exe']).toBe('bun-windows-x64-baseline');
  for (const name of ['lumen-linux-x64', 'lumen-linux-arm64', 'lumen-windows-x64.exe'] as const) {
    expect(runtimeFor(name, 'darwin', 'x64')).toBeNull();
  }
});
