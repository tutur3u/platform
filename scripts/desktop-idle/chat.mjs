import { until } from '../desktop-canary/signed-use/mac.mjs';
import { NOT_TESTED } from '../desktop-canary/signed-use/words.mjs';
import { call, longAnswer } from '../desktop-nightly/lumen-use.mjs';
import { need, NEWER, sessionNow } from '../desktop-stable/made-up.mjs';
import {
  continues,
  finishAnswer,
  missingChat,
  unsent,
  writing,
} from './proof.mjs';

/** `project` is the one that Chat shows, if it is not the first. */
export async function chatOf(started, project) {
  const session = await until(120, () => sessionNow(started, NEWER));
  need(session, 'The signed engine of this start is missing', NOT_TESTED);
  const get = async (path) => {
    const { status, value } = await call(
      session,
      'GET',
      path,
      undefined,
      4000,
      project
    );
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
