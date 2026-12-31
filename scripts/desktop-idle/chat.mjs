import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { run, until } from '../desktop-canary/signed-use/mac.mjs';
import { NOT_TESTED } from '../desktop-canary/signed-use/words.mjs';
import { ENGINE } from '../desktop-nightly/contents.mjs';
import { call, longAnswer } from '../desktop-nightly/lumen-use.mjs';
import { need, NEWER, TARGET } from '../desktop-stable/made-up.mjs';
import { engineFault, processesIn } from '../desktop-stable/proof.mjs';
import {
  continues,
  finishAnswer,
  missingChat,
  unsent,
  writing,
} from './proof.mjs';

const folder = join(TARGET.data, 'Lumen/data');
const read = (name) => readFileSync(join(folder, name), 'utf8');

// The Stable session helper is private to made-up.mjs. Apply the same checks
// before using the ephemeral loopback session of this fresh installed app.
async function connect(started) {
  try {
    const note = JSON.parse(read('lumen.pid'));
    const processes = processesIn(
      run(
        'env',
        'TZ=UTC',
        'LC_ALL=C',
        'ps',
        '-axww',
        '-o',
        'pid=,ppid=,lstart=,args='
      )
    );
    const expected = {
      app: started.pid,
      since: started.since,
      program: join(TARGET.app, ENGINE),
    };
    if (engineFault(note, processes, expected)) return null;
    const origin = `http://127.0.0.1:${note.port}`;
    const closed = await fetch(`${origin}/api/meta`, {
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    await closed.body?.cancel();
    if (closed.status !== 401) return null;
    const session = { origin, secret: read('session-token').trim() };
    if (!session.secret) return null;
    const { status, value } = await call(
      session,
      'GET',
      'meta',
      undefined,
      5000
    );
    if (
      status !== 200 ||
      value?.version !== NEWER.engine.version ||
      String(value.format) !== NEWER.engine.format ||
      realpathSync(value.dataDir) !== realpathSync(folder)
    )
      return null;
    return session;
  } catch {
    return null;
  }
}

export async function chatOf(started) {
  const session = await until(120, () => connect(started));
  need(session, 'The signed engine of this start is missing', NOT_TESTED);
  const get = async (path) => {
    const { status, value } = await call(session, 'GET', path, undefined, 4000);
    if (missingChat(path, status)) return null;
    need(
      status === 200 && value !== null,
      'Missing engine evidence',
      NOT_TESTED
    );
    return value;
  };
  const empty = async () =>
    need(
      unsent(await get('chat'), await get('answers')),
      'Unexpected chat or answer'
    );
  await empty();

  return {
    empty,
    async begin() {
      const held = await longAnswer(session);
      try {
        need(held.passed, 'The local model did not receive the question');
        const first = await until(15, async () =>
          writing(await get('answers'))
        );
        need(first, 'No active answer');
        return {
          async check() {
            need(
              continues(first, await get('answers')),
              'The answer was interrupted'
            );
          },
          async finish() {
            const { detail, fault } = await finishAnswer(
              first,
              held,
              get,
              until
            ).catch((error) => {
              console.log('Stored answer check unavailable');
              throw error;
            });
            // The locked stage withholds errors. Only fixed verdicts may leave it.
            if (fault) console.log('FAIL stored answer', fault);
            need(detail, fault);
            console.log('PASS stored answer');
          },
          release: held.end,
        };
      } catch (error) {
        await held.end();
        throw error;
      }
    },
  };
}
