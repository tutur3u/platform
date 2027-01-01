import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { createLumenService } from '../src/main/lumen/service.ts';
import { aFolder, aProgram } from './lumen-help.ts';

test(
  'a start that nobody asked for is checked the same, and refused without a box',
  { skip: process.platform === 'win32', timeout: 60_000 },
  async (t) => {
    const folder = join(aFolder(t), 'Lumen');
    let why: string | null = 'signature';
    let checks = 0;
    let boxes = 0;
    const service = createLumenService({
      folder,
      engine: aProgram(t),
      keychain: false,
      offline: true,
      language: 'en',
      contract: { version: '0.0.1', format: 23 },
      async refused() {
        checks += 1;
        return why;
      },
      async ask() {
        boxes += 1;
        return 0;
      },
    });
    t.after(() => service.close());
    assert.equal(await service.open(undefined, true), false);
    assert.equal(checks, 1);
    assert.equal(existsSync(folder), false);
    assert.equal(boxes, 0);
    // The next page that needs it is told, after a check of its own.
    assert.equal(await service.open(), false);
    assert.equal(checks, 2);
    assert.equal(boxes, 1);
    why = null;
    assert.equal(await service.open(undefined, true), true);
    assert.ok(service.session);
  }
);
