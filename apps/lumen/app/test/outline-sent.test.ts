// The plan of a research answer is a request of its own. Once it is there, the question and its records were with the model, so
// nothing that holds the answer back may say that nothing was sent. Every model, key and record here is invented.
import { afterEach, describe, expect, test } from 'bun:test';
import { observedChat } from '../src/chat/types';
import { trackActivity } from '../src/chat/activity';
import { LumenError } from '../src/errors';
import { heldBack } from '../src/generate/chosen-model';
import { GenerationService } from '../src/generate/service';
import type { TextInput } from '../src/generate/types';
import { en as english } from '../src/ui/i18n/en';
import { vi as vietnamese } from '../src/ui/i18n/vi';
import { markUsed } from '../src/web/ours';
import { WIRE } from './fixtures/answer-wire';
import { cleanUp, limitedWorkshop } from './fixtures/limited-chat';
import { cleanUp as closeTowns, code } from './fixtures/lookup-town';
import { coast } from './fixtures/web-coast';
import { canaryKey } from './helpers';

afterEach(() => { cleanUp(); closeTowns(); });
const NOTHING = { en: /nothing was sent|not sent/i, vi: /chưa gửi|chưa có gì|không có gì/i };
/** What a person reads for a code, in both languages. */
const said = (reason: string) => [english, vietnamese].map((words) => (words as Record<string, string>)[`error.${reason}`]!);

/** Asks once. The request with number `at` is refused with `reason` right before it leaves. With `stays`, the project is told to stay on this computer just before that. */
async function refused(reason: string, at: number, { thinking = 'research' as 'research' | 'standard', stays = false } = {}) {
  const own = limitedWorkshop();
  let here = false;
  Object.defineProperty(own.store, 'staysHere', { get: () => here });
  let asked = 0;
  let sent = 0;
  const generation = new GenerationService(own.store, [{ id: 'cloud', label: 'cloud', defaultModel: 'm', local: false, ready: async () => true, generate: async () => [],
    prepareText: async () => async (input: TextInput) => {
      asked += 1;
      if (asked === at) { here = stays; throw new LumenError(reason, 409); }
      input.still?.();
      sent += 1;
      return 'Look at the plans.';
    } }]);
  const id = own.open();
  const ended = await generation.ask({ provider: 'cloud', model: 'm', question: 'What about the kiln?', threadId: id, observed: observedChat(own.chats.detail(id)), trace: trackActivity(thinking, () => {}) })
    .then(() => 'done', (error: { code?: string }) => error.code);
  return { ended, sent };
}

describe('an answer held back after its plan', () => {
  test.each([
    ['key_changed', 'outline_sent'], ['suggest_no_model', 'outline_sent'], ['suggest_model_changed', 'outline_sent'],
    ['web_ours', 'outline_sent_web'], ['chat_tag_changed', 'outline_sent_tag'], ['chat_tag_room', 'outline_sent_tag'],
    ['record_erased', 'answer_erased'], ['project_stays_here', 'stays_here_stopped'], ['local_link_on', 'reply_stopped'],
    // These never said that nothing was sent.
    ['chat_stale', 'chat_stale'], ['provider_error', 'provider_error'],
  ])('%s becomes %s', async (reason, expected) => {
    expect(await refused(reason, 2)).toEqual({ ended: expected, sent: 1 });
    expect(heldBack(expected)).toBe(false);
    const [en, vi] = said(expected);
    expect(en).not.toMatch(NOTHING.en);
    expect(vi).not.toMatch(NOTHING.vi);
  });

  test.each(['key_changed', 'suggest_no_model', 'local_link_on'])('%s in a project that was told to stay here meanwhile names that, not the key or the model', async (reason) => {
    expect(await refused(reason, 2, { stays: true })).toEqual({ ended: 'stays_here_stopped', sent: 1 });
  });
});

test.each(['key_changed', 'web_ours', 'chat_tag_changed', 'project_stays_here'])('%s before anything left still says that nothing was sent', async (reason) => {
  expect(await refused(reason, 1)).toEqual({ ended: reason, sent: 0 });
  expect(await refused(reason, 1, { thinking: 'standard' })).toEqual({ ended: reason, sent: 0 });
  const [en, vi] = said(reason);
  expect(en).toMatch(NOTHING.en);
  expect(vi).toMatch(NOTHING.vi);
});

test.each([['outline_sent', /key, the model or a setting/, /khóa, mô hình hoặc cài đặt/], ['outline_sent_tag', /something you chose/, /một mục bạn chọn/], ['outline_sent_web', /used the web/, /đã dùng web/]])('%s says what was sent and why there is no answer', (reason, en, vi) => {
  const [inEnglish, inVietnamese] = said(reason);
  expect(inEnglish).toMatch(/^Your question and the records for the research plan were already sent/);
  expect(inEnglish).toMatch(en);
  expect(inVietnamese).toMatch(/^Câu hỏi và các bản ghi dùng cho kế hoạch nghiên cứu đã được gửi/);
  expect(inVietnamese).toMatch(vi);
});

describe('in the whole app', () => {
  type Own = Awaited<ReturnType<typeof coast>>;
  test.each<[string, string, string, (own: Own) => unknown]>([
    ['another key saved', 'openai', 'outline_sent', (own) => own.app.secrets.set('openai', canaryKey())],
    ['the web used by another chat', 'tuturuuu-ai', 'outline_sent_web', (own) => markUsed(own.store)],
  ])('%s while the plan is written', async (_, provider, expected, change) => {
    const own: Own = await coast(provider, [async () => { await change(own); return Response.json(WIRE[provider]!.whole('Look at the lantern.')); }], { asShipped: true, on: false });
    const chat = await own.open();
    expect(code(await own.ask(chat, 'Where does the lantern hang?', undefined, { thinking: 'research' }))).toBe(expected);
    expect(own.calls).toHaveLength(1);
    expect((await own.detail(chat)).turns).toEqual([]);
  }, 30_000);
});
