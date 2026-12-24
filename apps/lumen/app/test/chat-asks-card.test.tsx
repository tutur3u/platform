import { afterEach, expect, test } from 'bun:test';
import type { AskCard, AskPick } from '../src/chat-asks/types';
import type { ChatTurn } from '../src/chat/types';
import { dropAsks } from '../src/ui/lib/ask-drafts';
import { browserPage, eventually, rest } from './browser-page';

const page = browserPage(async () => Response.json({ supported: false, models: [], job: { state: 'idle' } }));
const card: AskCard = { tail: 0, questions: [
  { kind: 'single', question: 'Which Mai?', options: [{ label: 'Mai Tran', recommended: true }, { label: 'Mai Pham' }] },
  { kind: 'multiple', question: 'Which days?', options: [{ label: 'Monday' }, { label: 'Friday' }] },
  { kind: 'text', question: 'What budget?' },
] };
const turn = (id: string, activity: object = {}): ChatTurn => ({ id, question: 'Q', answer: 'A', sources: [], provider: 'p', model: 'm', createdAt: 1, activity: { mode: 'standard', steps: [], ...activity } });
const picks: AskPick[] = [{ picked: [1] }, { picked: [0] }, {}];
// Choices outlive the page, so a card of the same name in a later test file would start with them.
afterEach(() => dropAsks('chat'));

test('a card sends what was chosen, folds, and says what another answer deletes', async () => {
  const [{ createRoot }, { QueryClient, QueryClientProvider }, { I18nProvider }, { ChatAsk }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('../src/ui/i18n'), import('../src/ui/components/chat-ask-card'),
  ]);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const place = page.document.getElementById('root')!;
  const root = createRoot(place as unknown as HTMLElement);
  const sent: unknown[][] = [];
  const show = (props: object) => root.render(<QueryClientProvider client={client}><I18nProvider>
    <ChatAsk turn={turn('one')} card={card} going={false} threadId="chat" disabled={false} onAnswer={(...all) => { sent.push(all); }} {...props} />
  </I18nProvider></QueryClientProvider>);
  const button = (name: string) => [...place.querySelectorAll('button')].find((item) => item.textContent === name) as unknown as HTMLElement | undefined;
  const press = (item: Element | null | undefined) => item!.dispatchEvent(new (page as unknown as { Event: typeof Event }).Event('click', { bubbles: true, cancelable: true }));
  const submit = () => press(button('Send answer') ?? button('Let Lumen decide'));
  show({});
  await eventually(() => Boolean(button('Let Lumen decide')));
  expect(place.textContent).toContain('Recommended');
  // Said before the first question, so a card never looks like Lumen's own words.
  expect(place.textContent).toStartWith('The model wrote these questions. Don\'t enter passwords or keys.Which Mai?');
  // Meant for what stood there before the card.
  submit();
  expect(sent).toEqual([]);
  await rest(550);
  press(place.querySelectorAll('[role="radio"]')[1]);
  press(place.querySelectorAll('[role="checkbox"]')[0]);
  await eventually(() => Boolean(button('Send answer')));
  submit();
  expect(sent).toEqual([['> Which Mai?\n> - Mai Pham\n\n> Which days?\n> - Monday\n\n> What budget?\n> - You decide', picks, undefined]]);
  show({ going: true });
  await eventually(() => place.textContent!.includes('Answered') && !button('Change answer'));
  show({ next: { turn: turn('two', { answers: picks }), later: 3 } });
  await eventually(() => Boolean(button('Change answer')));
  press(button('Change answer'));
  await eventually(() => place.textContent!.includes('3 later messages and their replies are deleted.'));
  expect([...place.querySelectorAll('[role="radio"]')].map((item) => item.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false', 'false']);
  press(button('Keep my answer'));
  await eventually(() => Boolean(button('Change answer')));
  expect(sent).toHaveLength(1);
  // The small chat rewrites nothing.
  show({ fixed: true, next: { turn: turn('two', { answers: picks }), later: 0 } });
  await eventually(() => !button('Change answer'));
  root.unmount();
  // React ends its work after that, and still needs the page.
  await rest();
  client.clear();
});

test('an amount and days are only sent once they were chosen, and own words take their place', async () => {
  const { choose, picksOf, startOf } = await import('../src/ui/lib/ask-drafts');
  const questions: AskCard['questions'] = [{ kind: 'slider', question: 'How far?', min: 0, max: 100, step: 5 }, { kind: 'dates', question: 'When?' }];
  const start = startOf({ questions });
  expect(picksOf(start)).toEqual([{}, {}]);
  const chosen = [{ ...start[0]!, value: 35 }, { ...start[1]!, value: '2026-12-28', until: '2026-12-30' }];
  expect(picksOf(chosen)).toEqual([{ value: 35 }, { value: '2026-12-28', until: '2026-12-30' }]);
  expect(picksOf(startOf({ questions }, picksOf(chosen)))).toEqual(picksOf(chosen));
  expect(picksOf([{ ...choose(chosen[0], false, 'other'), text: 'not far' }])).toEqual([{ text: 'not far' }]);
});

test('a choice takes the place of the last one, or joins it where several fit', async () => {
  const { choose, picksOf, startOf } = await import('../src/ui/lib/ask-drafts');
  const [one] = startOf(card);
  expect(choose(choose(one, false, 0), false, 1).picked).toEqual([1]);
  expect(picksOf([choose({ ...choose(one, false, 0), text: 'mine' }, false, 'other')])).toEqual([{ text: 'mine' }]);
  expect(picksOf([choose(choose(one, true, 1), true, 0)])).toEqual([{ picked: [0, 1] }]);
  expect(picksOf([choose(choose(one, true, 1), true, 'decide')])).toEqual([{}]);
  // Words stay for when somebody comes back to them, and are not sent meanwhile.
  expect(picksOf([choose({ picked: [], other: true, text: 'mine' }, false, 0)])).toEqual([{ picked: [0] }]);
});

test('the messages around a card know it', async () => {
  const { askAround } = await import('../src/ui/lib/ask-around');
  const turns = [turn('a', { ask: card }), turn('b', { answers: picks }), turn('c'), turn('d', { ask: card })];
  expect(askAround(turns, turns[0]!, false)).toEqual({ asked: undefined, next: turns[1], later: 2, going: false });
  expect(askAround(turns, turns[1]!, false)).toEqual({ asked: card });
  expect(askAround(turns, turns[3]!, true)).toMatchObject({ next: undefined, later: 0, going: true });
});
