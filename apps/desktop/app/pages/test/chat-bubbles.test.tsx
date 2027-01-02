import { afterAll, beforeAll, expect, test } from 'bun:test';
import { parseHTML } from 'linkedom';
import type { ReactNode } from 'react';
import { renderToReadableStream, renderToStaticMarkup } from 'react-dom/server';
import { type Stage, stepsOf, usedFor } from '../../src/shared/lumen-activity';
import '../src/ui/components/markdown-renderer';
import { I18nProvider } from '../src/ui/i18n';
import { askedAt, sentOf, TimeOfDay } from '../src/ui/routes/chat/bubbles';
import { Message, Unfinished } from '../src/ui/routes/chat/messages';

const before = {
  document: globalThis.document,
  language: Object.getOwnPropertyDescriptor(navigator, 'language'),
};
beforeAll(() => {
  globalThis.document = { documentElement: {} } as Document;
  Object.defineProperty(navigator, 'language', {
    value: 'en',
    configurable: true,
  });
});
afterAll(() => {
  globalThis.document = before.document;
  if (before.language)
    Object.defineProperty(navigator, 'language', before.language);
  else Reflect.deleteProperty(navigator, 'language');
});

async function shown(part: ReactNode) {
  const page = <I18nProvider>{part}</I18nProvider>;
  await (
    await renderToReadableStream(page)
  ).allReady;
  return parseHTML(
    `<!doctype html><html><head></head><body>${renderToStaticMarkup(page)}</body></html>`
  ).document;
}
const far = (more: object = {}) => ({
  ...{ change: 1, state: 'writing' as const, text: '' },
  ...more,
});
const pending = (more: object) =>
  shown(
    <Unfinished
      isHere
      model="Small"
      pending={{ question: 'Hello', ...more } as never}
      onLook={() => {}}
    />
  );
const status = (page: Document) =>
  page.querySelector('.chat-sent')?.getAttribute('data-is');

test('a message says no more than what was reported', () => {
  expect(sentOf({ question: 'Hello' })).toBe('sending');
  expect(sentOf({ run: 'a' })).toBe('delivered');
  expect(sentOf({ run: 'a', far: far({ stages: ['answer'] }) })).toBe(
    'delivered'
  );
  expect(sentOf({ run: 'a', far: far({ read: true }) })).toBe('read');
  // A model that says nothing before its first word.
  expect(sentOf({ run: 'a', far: far({ text: 'Hi' }) })).toBe('read');
});

test('the dots stand only while something is at work, and the words take their place', async () => {
  const sending = await pending({});
  expect([
    status(sending),
    sending.querySelector('.chat-dots'),
    sending.querySelector('.chat-face'),
  ]).toEqual(['sending', null, null]);
  // The model may still have to be loaded.
  const taken = await pending({ run: 'a' });
  expect([status(taken), taken.querySelector('.chat-dots')]).toEqual([
    'delivered',
    null,
  ]);
  const working = await pending({ run: 'a', far: far({ stages: ['answer'] }) });
  expect(working.querySelectorAll('.chat-dots').length).toBe(1);
  expect(working.querySelector('.chat-steps')).toBeNull();
  const writing = await pending({ run: 'a', far: far({ text: 'Hi there' }) });
  expect([status(writing), writing.querySelector('.chat-dots')]).toEqual([
    'read',
    null,
  ]);
  expect(writing.querySelector('.chat-mira > .chat-face')).not.toBeNull();
  const failed = await pending({ failed: 'timeout' });
  expect([
    status(failed),
    failed.querySelector('.chat-dots'),
    failed.querySelector('.chat-face'),
  ]).toEqual(['unanswered', null, null]);
  // Whether it arrived isn't known.
  expect(status(await pending({ failed: 'unknown' }))).toBeUndefined();
});

test('a line stands above the answer only when something was used', () => {
  const none: Stage[][] = [
    [],
    ['search', 'history', 'context', 'answer', 'complete'].slice(0, 2) as Stage[],
    [{ kind: 'search', elapsedMs: 2 }, { kind: 'context', count: 0 }],
    ['thinking', 'profile', 'answer', 'citations', 'complete'],
    // Something was found, and the answer names none of it.
    [{ kind: 'context', count: 3 }, { kind: 'citations', count: 0 }],
    [{ kind: 'search', tool: 'open', count: 1 }, 'answer'],
  ];
  for (const stages of none) expect(usedFor(stages)).toBeUndefined();
  expect(usedFor([{ kind: 'citations', count: 2 }])).toBe('records');
  expect(usedFor([{ kind: 'memories', count: 1 }, 'answer'])).toBe('memories');
  expect(usedFor([{ kind: 'chats', count: 2 }, 'outline'])).toBe('chats');
});

const turn = {
  ...{ id: 'turn', question: 'Who?', answer: 'Ines.', sources: [] },
  ...{ provider: 'ollama', model: 'small', createdAt: 60_000 },
};
test('the line is outside the bubble, and its times are inside the line', async () => {
  const stages: Stage[] = [
    { kind: 'search', elapsedMs: 10 },
    { kind: 'context', elapsedMs: 40, count: 3 },
    { kind: 'answer', elapsedMs: 45 },
    { kind: 'citations', elapsedMs: 1_945, count: 1 },
    { kind: 'complete', elapsedMs: 2_000 },
  ];
  const page = await shown(<Message turn={{ ...turn, stages }} isLast />);
  const line = page.querySelector('.chat-steps')!;
  expect(line.closest('.chat-answer')).toBeNull();
  expect(line.querySelector('summary')?.textContent).toBe(
    'Searched your records'
  );
  expect(
    [...line.querySelectorAll('li')].map(({ textContent }) => textContent)
  ).toEqual([
    'Searched your records30 ms',
    'Read what fits · 35 ms',
    'Wrote the answer1,900 ms',
    'Total2,000 ms',
  ]);
  // Thinking is part of the time of the answer, and named once.
  expect(
    stepsOf([
      { kind: 'thinking', durationMs: 400 },
      { kind: 'answer', elapsedMs: 50 },
      { kind: 'complete', elapsedMs: 1_050 },
    ])
  ).toEqual({
    steps: [
      { stage: { kind: 'thinking', durationMs: 400 }, ms: 400 },
      { stage: { kind: 'answer', elapsedMs: 50 }, ms: 600 },
    ],
    total: 1_050,
  });
  expect(status(page)).toBe('read');
  expect(askedAt({ ...turn, stages })).toBe(58_000);
  // Only the last message says where it is.
  expect(status(await shown(<Message turn={{ ...turn, stages }} />))).toBe(
    undefined
  );
  expect(
    (await shown(<Message turn={{ ...turn, stages: ['answer'] }} />))
      .querySelector('.chat-steps')
  ).toBeNull();
});

test('under a message there is only the clock, and the whole date is its title', async () => {
  const at = new Date(2026, 11, 31, 18, 36).getTime();
  const time = (await shown(<TimeOfDay at={at} />)).querySelector('time');
  expect(time?.textContent).toBe('18:36');
  expect(time?.getAttribute('title')).toBe('31 Dec 2026, 18:36');
});
