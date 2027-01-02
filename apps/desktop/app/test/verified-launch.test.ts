import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import {
  approveLaunch,
  authorizeBuild,
  processCheck,
} from '../src/main/engine/verified-launch.ts';
import { aFolder, aProgram } from './lumen-help.ts';
import { createLumenService } from '../src/main/lumen/service.ts';
import { REFUSALS } from '../src/main/lumen/refusal.ts';
import { startEngine } from '../src/main/lumen/engine.ts';

const profile = {
  home: '/fixture',
  tmp: '/fixture/tmp',
  data: '/fixture/data',
  port: 51111,
  keychain: false,
};
const line = (kind: string, pid: number, n: string) =>
  JSON.stringify({ kind, pid, nonce: n.repeat(64) }) + '\n';
const guardian = line('guardian', 10, 'a');
const service = line('service', 11, 'b');
function fixture(
  check: Parameters<typeof approveLaunch>[2],
  current = () => true
) {
  const stdin = new PassThrough(),
    stdout = new PassThrough();
  const child = { stdin, stdout, pid: 10, exitCode: null, signalCode: null };
  const replies: string[] = [];
  stdin.on('data', (bytes) => replies.push(bytes.toString()));
  const stopped = Promise.withResolvers<string>();
  const ready = approveLaunch(
    child as unknown as Parameters<typeof approveLaunch>[0],
    profile,
    check,
    current,
    (reason) => stopped.resolve(reason)
  );
  return { stdout, replies, ready, stopped: stopped.promise };
}
test('profile goes only to the verified service and each worker needs its own decision', async () => {
  const checks: number[][] = [];
  const f = fixture(async (pid, parent) => {
    checks.push([pid, parent]);
  });
  f.stdout.write(guardian.slice(0, 4));
  f.stdout.write(guardian.slice(4) + service);
  assert.equal(await f.ready, 11);
  assert.equal(f.replies[0], guardian);
  assert.deepEqual(JSON.parse(f.replies[1]!), {
    ...JSON.parse(service),
    profile,
  });
  f.stdout.end(
    line('document', 12, 'c') +
      line('speech', 14, 'e') +
      line('unlock', 13, 'd')
  );
  await f.stopped;
  assert.deepEqual(checks, [
    [10, process.pid],
    [11, 10],
    [12, 11],
    [14, 11],
  ]);
  assert.equal(f.replies[2], line('document', 12, 'c'));
  assert.equal(f.replies[3], line('speech', 14, 'e'));
  assert.equal(f.replies.length, 4);
});
for (const [why, input] of Object.entries({
  wrongGuardian: line('guardian', 12, 'a'),
  replay: guardian + line('service', 11, 'a'),
  malformed: '{\n',
  oversize: 'x'.repeat(16384),
  order: service,
  duplicate: guardian + guardian,
})) {
  test('refuse ' + why, async () => {
    const f = fixture(async () => {});
    f.stdout.end(input);
    await assert.rejects(f.ready);
    assert.ok(f.replies.every((reply) => reply === guardian));
  });
}
test('a lock or changed image while verification is pending prevents disclosure', async () => {
  for (const lock of [true, false]) {
    let active = true;
    const f = fixture(
      async (pid) => {
        if (pid === 11) {
          if (lock) active = false;
          else throw new Error('signature');
        }
      },
      () => active
    );
    f.stdout.write(guardian + service);
    await assert.rejects(f.ready);
    assert.deepEqual(f.replies, [guardian]);
    f.stdout.end();
  }
});
test('bind the running image and refuse a changed parent', async () => {
  const hash = 'a'.repeat(40);
  let calls = 0;
  const check = processCheck(
    'com.tuturuuu.desktop.canary',
    hash,
    async (tool, args) => {
      if (tool === '/bin/ps') return ++calls === 1 ? ' 10 start' : ' 15 start';
      assert.equal(tool, '/usr/bin/codesign');
      assert.equal(args.at(-1), '11');
      assert.ok(args.includes('-R'));
      assert.ok(args[2]?.includes('cdhash H"' + hash + '"'));
      assert.ok(args[2]?.includes('com.tuturuuu.desktop.canary.engine'));
      return '';
    }
  );
  await assert.rejects(check(11, 10), /Unverified/);
  assert.equal(calls, 2);
});
// In pieces, because the packaging of the public app changes whole names in
// the tests as well.
const ROOT = ['com', 'tuturuuu', 'desktop'].join('.');
const ENGINES = new Map([
  [ROOT, ROOT + '.lumen'],
  ...['nightly', 'canary', 'dev'].map(
    (name) => [ROOT + '.' + name, ROOT + '.' + name + '.engine'] as const
  ),
]);

test('each app accepts an engine with its own name and no other', async () => {
  const names = [
    ...ENGINES.values(),
    ...ENGINES.keys(),
    ROOT + '.engine',
    ROOT + '.nightly.lumen',
    ROOT + '.canary.lumen',
    ROOT + '.lumen.engine',
  ];
  for (const [bundle, own] of ENGINES)
    for (const signed of names) {
      const check = processCheck(bundle, 'a'.repeat(40), async (tool, args) => {
        if (tool === '/bin/ps') return ' 10 start';
        // What codesign does with the whole rule: one wrong line is a no.
        if (!args[2]?.split(' and ').includes(`identifier "${signed}"`))
          throw new Error('another name');
        return '';
      });
      if (signed === own) await check(11, 10);
      else
        await assert.rejects(
          check(11, 10),
          /another name/,
          `${bundle} with ${signed}`
        );
    }
});

test('an app with any other ID starts no engine', async () => {
  for (const bundle of [
    '',
    'com.tuturuuu',
    ROOT + '.',
    ROOT + '.lumen',
    ROOT + '.engine',
    ROOT + '.beta',
    ROOT + '.Canary',
    ROOT + '.canary.trial',
    ROOT + '.nightly\n',
    ROOT + '" or identifier "x',
    'x' + ROOT,
    'com.example.desktop',
  ]) {
    assert.throws(
      () => processCheck(bundle, 'a'.repeat(40), async () => ''),
      /Unverified/,
      bundle
    );
    await assert.rejects(
      authorizeBuild(bundle, 44, 'a'.repeat(64), 'b'.repeat(40), async () => {
        throw new Error('asked the system');
      }),
      /Unverified/,
      bundle
    );
  }
});

for (const port of [
  4747,
  41111,
  'Number(process.argv[4])===51111?51112:51111',
]) {
  test(
    'no requests to an unexpected port ' + port,
    { skip: process.platform === 'win32' },
    async (t) => {
      const request = t.mock.method(globalThis, 'fetch', async () => {
        throw new Error('Unexpected request');
      });
      const program = aProgram(
        t,
        `
 const home=process.env.LUMEN_HOME;
 const {writeFileSync}=require('node:fs');
 writeFileSync(home+'/session-token','a'.repeat(43));
 writeFileSync(home+'/lumen.pid',JSON.stringify({pid:process.pid,port:${port},open:false}));
 setInterval(()=>{},1000);`
      );
      const engine = await startEngine({
        folder: aFolder(t),
        program,
        keychain: false,
        offline: true,
      });
      t.after(() => engine.stop());
      await assert.rejects(engine.ready, /unexpected port/);
      assert.equal(request.mock.callCount(), 0);
    }
  );
}

test('the running app must authenticate both engine identities and its build together', async () => {
  const signed = 'a'.repeat(64),
    code = 'b'.repeat(40);
  const check = async (tool: string, args: string[]) => {
    assert.equal(tool, '/usr/bin/codesign');
    assert.equal(args.at(-1), String(process.pid));
    const rule = args[2] ?? '';
    if (
      !rule.includes('info[TuturuuuBuild] = "44"') ||
      !rule.includes('info[TuturuuuEngineSHA256] = "' + signed + '"') ||
      !rule.includes('info[TuturuuuEngineCDHash] = "' + code + '"')
    )
      throw new Error('mixed build');
    return '';
  };
  const authorize = (build: number, sha: string, cd: string) =>
    authorizeBuild('com.tuturuuu.desktop.canary', build, sha, cd, check);
  assert.equal(typeof (await authorize(44, signed, code)), 'function');
  await assert.rejects(authorize(44, signed, 'c'.repeat(40)), /mixed build/);
  await assert.rejects(authorize(44, 'd'.repeat(64), code), /mixed build/);
  await assert.rejects(authorize(45, signed, code), /mixed build/);
});

for (const language of ['en', 'vi'] as const) {
  test(
    'a swapped identity stops before launch and explains the refusal in ' +
      language,
    async (t) => {
      const messages: string[] = [];
      const service = createLumenService({
        folder: aFolder(t),
        engine: '/invalid/program',
        keychain: false,
        offline: true,
        language,
        refused: async () => null,
        signedIdentity: async () => 'a'.repeat(64),
        verifier: async () => {
          throw new Error('private path');
        },
        ask: async (question) => {
          messages.push(question.message);
          return 0;
        },
      });
      t.after(() => service.close());
      assert.equal(await service.open(), false);
      assert.equal(service.session, null);
      assert.equal(messages.length, 1);
      assert.match(
        messages[0] ?? '',
        language === 'vi' ? /không thể xác minh/ : /couldn’t verify/
      );
    }
  );
}

for (const language of ['en', 'vi'] as const) {
  for (const stage of ['first', 'last', 'missing']) {
    test(
      'one ' + language + ' verification notice at ' + stage,
      { skip: process.platform === 'win32' },
      async (t) => {
        let count = 0;
        const messages: string[] = [];
        const service = createLumenService({
          folder: aFolder(t),
          engine: stage === 'missing' ? '/invalid/missing-engine' : aProgram(t),
          language,
          offline: true,
          keychain: false,
          contract: { version: '0.0.1', format: 23 },
          refused: async () =>
            ++count === (stage === 'first' ? 1 : stage === 'last' ? 2 : 0)
              ? 'signature'
              : null,
          ...(stage === 'missing'
            ? {
                signedIdentity: async () => {
                  throw new Error('missing');
                },
              }
            : {}),
          ask: async (question) => {
            messages.push(question.message);
            return 0;
          },
        });
        t.after(() => service.close());
        assert.equal(await service.open(), false);
        assert.equal(service.session, null);
        assert.equal(messages.length, 1);
        assert.match(
          messages[0] ?? '',
          language === 'vi' ? /không thể xác minh/ : /couldn’t verify/
        );
      }
    );
  }
}

test(
  'concurrent active verification failures show one notice',
  { skip: process.platform === 'win32' },
  async (t) => {
    let deny = false;
    const messages: string[] = [];
    const service = createLumenService({
      folder: aFolder(t),
      engine: aProgram(t),
      offline: true,
      keychain: false,
      language: 'en',
      contract: { version: '0.0.1', format: 23 },
      refused: async () => (deny ? 'signature' : null),
      ask: async (question) => {
        messages.push(question.message);
        return 0;
      },
    });
    t.after(() => service.close());
    assert.equal(await service.open(), true);
    deny = true;
    const now = Date.now;
    t.mock.method(Date, 'now', () => now() + 11 * 60000);
    assert.deepEqual(
      await Promise.all([service.maySendKey(), service.maySend()]),
      [false, false]
    );
    assert.equal(messages.length, 1);
    assert.equal(service.session, null);
  }
);

for (const why of ['slow', 'unknown']) {
  test(
    'interrupted verification gives a retry message for ' + why,
    async (t) => {
      const messages: string[] = [];
      const service = createLumenService({
        folder: aFolder(t),
        engine: '/invalid/program',
        offline: true,
        keychain: false,
        language: 'en',
        refused: async () => {
          if (why === 'slow') return why;
          throw new Error('private');
        },
        ask: async (question) => {
          messages.push(question.detail);
          return 0;
        },
      });
      t.after(() => service.close());
      assert.equal(await service.open(), false);
      assert.deepEqual(messages, ['Try opening it again in a moment.']);
    }
  );
}

test('verified EOF stops the process without masking its eventual refusal', async () => {
  for (const [code, why] of [
    [74, 'data-missing-or-damaged'],
    [75, 'no-earlier-records'],
    [76, 'copy-failed'],
  ] as const) {
    const f = fixture(async () => {});
    f.stdout.end(guardian + service);
    assert.equal(await f.ready, 11);
    assert.equal(await f.stopped, 'verified-eof');
    assert.equal(REFUSALS.get(code), why);
  }
  const partial = fixture(async () => {});
  partial.stdout.end(guardian + service + '{');
  assert.equal(await partial.ready, 11);
  assert.equal(await partial.stopped, 'verification-failed');
});
