import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import {
  answering,
  beginAnswer,
  beginOwnAnswer,
} from '../src/main/engine/answers.ts';
import { nativeContract } from '../src/main/engine/contract.ts';
import type { Contract } from '../src/main/lumen/engine.ts';
import { setLocked } from '../src/main/lock/state.ts';
import { stays } from '../src/main/updates/stays.ts';
import { aService, contents, giveSamples } from './lumen-service-help.ts';
import { aFolder, aProgram, letSay, runningOf, until } from './lumen-help.ts';
const noWindows = { skip: process.platform === 'win32', timeout: 60_000 };

test(
  'an empty database where data was kept is no first start',
  noWindows,
  async (t) => {
    // As SQLite leaves it when nobody has put anything in: no format yet.
    const blank = Buffer.alloc(4_096);
    blank.write('SQLite format 3');
    blank[18] = 2;
    blank[19] = 2;
    const short = Buffer.alloc(60);
    for (const mark of ['kept-data', 'used'])
      for (const [what, left] of Object.entries({
        empty: Buffer.alloc(0),
        blank,
        short,
        other: Buffer.alloc(4_096, 7),
      })) {
        const { service, folder, data, program } = aService(t);
        giveSamples(program);
        mkdirSync(data, { recursive: true });
        writeFileSync(join(folder, mark), '');
        writeFileSync(join(data, 'lumen.db'), left);
        const before = contents(folder);
        for (const time of ['first', 'again']) {
          const why = `${mark}, ${what}, ${time}`;
          assert.equal(await service.open(), false, why);
          assert.equal(service.session, null, why);
          assert.deepEqual(contents(folder), before, why);
        }
        assert.deepEqual(runningOf(program), []);
      }
  }
);

test(
  'no page reaches an engine whose data could not be noted',
  noWindows,
  async (t) => {
    const { service, folder, data, program } = aService(t);
    // Nobody can write beside the data.
    letSay(data, 'closes.json', 0o500);
    assert.equal(await service.open(), false);
    assert.equal(service.session, null);
    assert.equal(existsSync(join(folder, 'kept-data')), false);
    assert.ok(await until(() => runningOf(program).length === 0));

    // The data is there, so the next start goes on with it and notes it.
    rmSync(join(data, 'closes.json'));
    const before = readFileSync(join(data, 'lumen.db'));
    assert.equal(await service.open(), true);
    assert.ok(existsSync(join(folder, 'kept-data')));
    assert.deepEqual(readFileSync(join(data, 'lumen.db')), before);
  }
);

test(
  'a note that was not kept for good is not enough the next time either',
  noWindows,
  async (t) => {
    const { service, folder, data, program } = aService(t);
    // The note can be written, but the folder can't be opened to keep it.
    letSay(data, 'closes.json', 0o300);
    for (const time of ['first', 'again']) {
      assert.equal(await service.open(), false, time);
      assert.equal(service.session, null, time);
      assert.ok(existsSync(join(folder, 'kept-data')), time);
      assert.ok(await until(() => runningOf(program).length === 0));
    }
    rmSync(join(data, 'closes.json'));
    assert.equal(await service.open(), true);
  }
);

test(
  'nothing is put beside a part of a copy that somebody put back',
  noWindows,
  async (t) => {
    // Without a note of ours and without the main file, as a copy that broke
    // off leaves it. The engine refuses it, and the samples are lying ready.
    for (const left of [
      'lumen.db-wal',
      'lumen.pid',
      'workspaces/one/lumen.db',
    ]) {
      const { service, folder, data, program } = aService(t, {
        engine: aProgram(t, 'process.exit(74);'),
      });
      giveSamples(program);
      mkdirSync(dirname(join(data, left)), { recursive: true });
      writeFileSync(join(data, left), 'made up');
      const before = readdirSync(data, { recursive: true }).sort();
      for (const time of ['first', 'again']) {
        const why = `${left}, ${time}`;
        assert.equal(await service.open(), false, why);
        assert.equal(service.session, null, why);
        assert.deepEqual(
          readdirSync(data, { recursive: true }).sort(),
          before,
          why
        );
        assert.equal(readFileSync(join(data, left), 'utf8'), 'made up', why);
      }
      assert.equal(existsSync(join(folder, 'kept-data')), false);
      assert.deepEqual(runningOf(program), []);
    }
  }
);

test(
  'a link anywhere around the folder opens nothing',
  noWindows,
  async (t) => {
    const elsewhere = aFolder(t);
    const old = join(elsewhere, 'app/Lumen/samples-only/data');
    mkdirSync(old, { recursive: true });
    writeFileSync(join(old, 'here.txt'), 'made up');
    const around = aFolder(t);
    symlinkSync(elsewhere, join(around, 'link'));
    const folder = join(around, 'link/app/Lumen');
    const before = contents(elsewhere);
    const { service, program } = aService(t, { folder });
    assert.equal(await service.open(), false);
    assert.deepEqual(contents(elsewhere), before);
    assert.deepEqual(readdirSync(join(elsewhere, 'app/Lumen')), [
      'samples-only',
    ]);
    assert.deepEqual(runningOf(program), []);
  }
);

test(
  'an unattended quit waits longer only after rest and never asks',
  noWindows,
  async (t) => {
    const reasons: string[] = [];
    const { service, data, asked } = aService(t, {
      idleSeconds: () => 3600,
      report(reason, milliseconds) {
        assert.ok(milliseconds >= 0);
        reasons.push(reason);
      },
    });
    assert.equal(await service.open(), true);
    letSay(data, 'silent.json', 2);
    assert.equal(await service.mayClose(true), true);
    assert.deepEqual(reasons, ['late', 'late', 'clear']);
    letSay(data, 'answers.json', [{ state: 'waiting' }]);
    assert.equal(await service.mayClose(true), false);
    assert.equal(await service.mayClose(true), false);
    assert.equal(asked.length, 0);
    assert.equal(await service.mayClose(), false);
    assert.equal(asked.length, 1);
    assert.deepEqual(reasons.slice(3), ['writing', 'writing', 'writing']);
  }
);

test(
  'native idle quit does not depend on an engine reply',
  noWindows,
  async (t) => {
    const { service, data, asked } = aService(t, { nativeChatOnly: true });
    assert.ok(await service.open());
    const engine = service.session;
    assert.ok(engine);
    letSay(data, 'silent.json', 9);
    assert.equal(await service.mayClose(), true);
    assert.equal(readFileSync(join(data, 'silent.json'), 'utf8'), '9');
    assert.equal(asked.length, 0);
    const first = beginAnswer(engine);
    const second = beginAnswer(engine);
    assert.ok(first && second);
    first.accepted();
    second.accepted();
    first.finished();
    first.finished();
    letSay(data, 'silent.json', 0);
    letSay(data, 'answers.json', [{ state: 'writing' }]);
    assert.equal(await service.mayClose(), false);
    assert.match(asked[0]?.message ?? '', /still writing/);
    second.finished();
    letSay(data, 'silent.json', 9);
    assert.equal(await service.mayClose(), true);
    assert.equal(asked.length, 1);
  }
);

test(
  'a pending send or uncertain transfer keeps quit guarded',
  noWindows,
  async (t) => {
    const { service, data, asked } = aService(t, { nativeChatOnly: true });
    assert.ok(await service.open());
    const engine = service.session;
    assert.ok(engine);
    const pending = beginAnswer(engine);
    assert.ok(pending);
    letSay(data, 'answers.json', []);
    assert.equal(await service.mayClose(), false);
    pending.failed(false);
    letSay(data, 'silent.json', 2);
    assert.equal(await service.mayClose(), false);
    assert.deepEqual(
      asked.map((q) => q.message),
      Array(2).fill('Chat isn’t responding.')
    );
    await service.close();
    assert.ok(await service.open());
    assert.equal(await service.mayClose(), true);
    assert.equal(asked.length, 2);
  }
);

test(
  'local policy and lock prevent launch, then a deliberate retry shares one start',
  noWindows,
  async (t) => {
    let off = true;
    const { service, checks, folder } = aService(t, { disabled: () => off });
    assert.equal(await service.open(), false);
    off = false;
    setLocked(true);
    assert.equal(await service.open(), false);
    assert.equal(checks.count, 0);
    assert.equal(existsSync(folder), false);
    setLocked(false);
    checks.why = 'signature';
    assert.equal(await service.open(), false);
    checks.why = null;
    const start = service.open();
    assert.equal(service.open(), start);
    assert.equal(await start, true);
    off = true;
    assert.equal(service.session, null);
    assert.equal(await service.open(), false);
    assert.equal(await service.maySendKey(), false);
    assert.equal(await service.maySend(), false);
  }
);

test('only live callers can complete a pending start', noWindows, async (t) => {
  for (const second of [false, true]) {
    const entered = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const { service, folder } = aService(t, {
      async refused() {
        entered.resolve();
        await resume.promise;
        return null;
      },
    });
    let first = true;
    let other = second;
    const one = service.open(() => first);
    await entered.promise;
    const two = service.open(() => other);
    first = false;
    resume.resolve();
    assert.deepEqual(await Promise.all([one, two]), [second, second]);
    other = false;
    assert.equal(Boolean(service.session), second);
    if (!second) assert.equal(existsSync(folder), false);
    await service.close();
  }
});

test(
  'native service requires authenticated success and the full contract',
  noWindows,
  async (t) => {
    const contract: Contract = { native: true, version: null, format: 23 };
    for (const status of [200, 201, 403, 500]) {
      const { service, data } = aService(t, { contract });
      letSay(data, 'status.json', status);
      letSay(data, 'meta.json', {
        contract: nativeContract,
        features: ['keys', 'offline'],
      });
      assert.equal(await service.open(), status === 200);
      if (status === 200) {
        assert.equal(service.session?.version, undefined);
        assert.equal(service.session?.contract, nativeContract);
        assert.ok(Object.isFrozen(service.session));
      } else assert.equal(service.session, null);
      await service.close();
    }
    for (const offline of [true, false]) {
      const wrong = aService(t, { contract, offline });
      letSay(wrong.data, 'meta.json', {
        contract: nativeContract,
        features: offline ? ['keys'] : ['keys', 'offline'],
      });
      assert.equal(await wrong.service.open(), false);
      assert.equal(wrong.service.session, null);
    }
    const missing = aService(t, { contract });
    assert.equal(await missing.service.open(), false);
    assert.equal(missing.service.session, null);
  }
);

test(
  'a missing-data notice survives release of its start demand',
  noWindows,
  async (t) => {
    let valid: () => boolean = () => false;
    const { service, folder } = aService(t, {
      notifyRecovery(_notice, _copies, current) {
        valid = current;
        return true;
      },
    });
    mkdirSync(folder, { mode: 0o700 });
    writeFileSync(join(folder, 'used'), 'yes');
    assert.equal(await service.open(), false);
    assert.equal(valid(), true);
    await service.close();
    assert.equal(valid(), false);
  }
);

test(
  'an answer that the app itself writes is asked about, and an update waits for it',
  noWindows,
  async (t) => {
    const { service, asked, checks } = aService(t, { nativeChatOnly: true });
    assert.ok(await service.open());
    const engine = service.session;
    assert.ok(engine);
    const ended = beginOwnAnswer(engine);
    t.after(ended);
    checks.button = 0;
    assert.equal(await service.mayClose(), false);
    assert.match(asked[0]?.message ?? '', /still writing/);
    assert.equal(await service.mayClose(true), false);
    assert.equal(asked.length, 1);
    checks.button = 1;
    assert.equal(await service.mayClose(), true);
    // Also while the engine is gone or another one runs.
    await service.close();
    checks.button = 0;
    assert.equal(await service.mayClose(), false);
    assert.equal(await service.mayClose(true), false);
    assert.equal(asked.length, 3);
    ended();
    ended();
    assert.equal(await service.mayClose(), true);
    assert.equal(asked.length, 3);
  }
);

test(
  'a deleted first project holds no update back, and a real reason is named',
  noWindows,
  async (t) => {
    const { service, data, asked } = aService(t, { nativeChatOnly: true });
    assert.ok(await service.open());
    letSay(data, 'deleted.json', true);
    const leaves = async () => {
      stays.begin('press');
      const isFree = await service.mayClose(true);
      stays.end(isFree);
      return isFree || stays.last;
    };
    // Nobody has asked anything since the start, so the app knows no project.
    assert.equal(await leaves(), true);
    // An answer in any project counts, also while the first one is deleted.
    letSay(data, 'answers.json', [{ state: 'writing' }]);
    assert.equal(await leaves(), 'writing');
    letSay(data, 'answers.json', []);
    letSay(data, 'silent.json', 2);
    assert.equal(await leaves(), 'silent');
    // Every other refusal of the engine stays one, and the next try asks anew.
    letSay(data, 'status.json', 500);
    assert.equal(await leaves(), 'silent');
    letSay(data, 'status.json', 410);
    assert.equal(await leaves(), 'silent');
    letSay(data, 'status.json', 200);
    assert.equal(await leaves(), true);
    // A question that broke off holds nothing back once the engine says no.
    const engine = service.session;
    assert.ok(engine);
    const broken = beginAnswer(engine);
    assert.equal(answering(engine), true);
    broken?.failed(false);
    assert.equal(answering(engine), false);
    assert.equal(await leaves(), true);
    assert.equal(await service.mayClose(), true);
    assert.equal(asked.length, 0);
  }
);
