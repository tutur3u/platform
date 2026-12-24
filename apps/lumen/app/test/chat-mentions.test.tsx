// The @ in the question box: which words count as a tag, the menu with its keys, and how a sent message shows them.
import { afterEach, expect, test } from 'bun:test';
import { useRef, useState } from 'react';
import type { TagUsed } from '../src/chat-tags/sent';
import type { ChatScope } from '../src/chat/types';
import { type BoxTag, copiedTags, copyTags, joinTags, labelFor, lookAlike, mentionAt, placesOf, sentTags, tagsBack, tagsEnded, tidyName, toldTags, untold, usedTags, withoutNames, withoutTag } from '../src/ui/lib/box-tags';
import { withMore } from '../src/ui/components/question-added';
import { browserPage, eventually, rest } from './browser-page';

const kiln: BoxTag = { type: 'record', id: 'kiln', label: 'Kiln', dataset: 'plans' };
const repair: BoxTag = { type: 'record', id: 'repair', label: 'Kiln repair', dataset: 'plans' };

test('words count as a tag only where they stand whole behind an @, the longest name first', () => {
  const found = (text: string) => placesOf(text, [kiln, repair]).map(({ tag, start, end }) => [tag.id, text.slice(start, end)]);
  expect(found('Is @Kiln repair or (@Kiln) first? @Kiln repair!')).toEqual([['repair', '@Kiln repair'], ['kiln', '@Kiln'], ['repair', '@Kiln repair']]);
  expect(found('mail@Kiln.example, @Kilns, @kiln, Kiln repair')).toEqual([]);
  expect(usedTags('About @Kiln', [kiln, repair, { type: 'record', id: 'above' }]).map(({ id }) => id)).toEqual(['kiln', 'above']);
  // Its words come back with undo, and the tag with them.
  expect(usedTags('', [kiln])).toEqual([]);
  expect(withoutTag('Ask @Kiln and @Kiln repair', [kiln, repair], kiln)).toEqual({ text: 'Ask Kiln and @Kiln repair', tags: [repair] });
});

test('only ids and places are sent, counted in the whole question, and nothing from a quote', () => {
  const question = '> See @Kiln repair\n\nWhat of @Kiln?';
  expect(sentTags(question, [kiln, repair])).toEqual([{ type: 'record', id: 'kiln', at: [28, 33] }]);
  expect(question.slice(28, 33)).toBe('@Kiln');
  expect(sentTags('What of @Kiln?', [{ type: 'record', id: 'kiln' }, { type: 'dataset', id: 'plans' }, kiln])).toEqual([{ type: 'dataset', id: 'plans' }, { type: 'record', id: 'kiln', at: [8, 13] }]);
  // What "Chat about this" put above the box goes as the page of the question.
  expect(sentTags('What of it?', [{ type: 'record', id: 'repair' }])).toEqual([]);
  const many = Array.from({ length: 19 }, (_, n): BoxTag => ({ type: 'dataset', id: `r${n}` }));
  expect(new Set(sentTags('@Kiln @Kiln @Kiln', [...many, kiln]).map(({ id }) => id)).size).toBe(20);
});

test('something outside is only marked for the limits the box had named it for', () => {
  const [plans, crew, other] = [['plans'], ['crew'], ['other', 'crew']].map((ids): ChatScope => ({ kind: 'collections', ids: ids! })) as [ChatScope, ChatScope, ChatScope];
  const [told] = toldTags([kiln], [{ tag: kiln, outside: true }], other);
  expect(sentTags('@Kiln', [told!], { kind: 'collections', ids: ['crew', 'other'] })).toEqual([{ type: 'record', id: 'kiln', at: [0, 5], outside: true }]);
  for (const scope of [plans, crew, undefined, { kind: 'all' }] as (ChatScope | undefined)[]) expect(sentTags('@Kiln', [told!], scope)).toEqual([{ type: 'record', id: 'kiln', at: [0, 5] }]);
  expect([untold([told!], other), untold([told!], crew), untold([kiln], other), untold([kiln], plans), untold([told!], { kind: 'all' }), untold([{ type: 'record', id: 'kiln' }], other)]).toEqual([false, true, true, false, false, false]);
  // Sent again from the box, only what it says then counts.
  expect(toldTags([told!], [{ tag: kiln, outside: false }], other)).toEqual([kiln]);
});

test('words written to a question keep their tags, and a name that stands for something else there gets a number', () => {
  const twin: BoxTag = { type: 'record', id: 'twin', label: 'Kiln', dataset: 'crew' };
  const live = { question: 'Is @Kiln hot?', tags: [kiln], provider: 'x', model: 'm' };
  expect(withMore(live, 'And @Kiln?', [kiln])).toMatchObject({ question: 'Is @Kiln hot?\n\nAnd @Kiln?', tags: [kiln] });
  const two = withMore(live, 'And @Kiln, or @Kiln repair?', [twin, repair])!;
  expect(two.question).toBe('Is @Kiln hot?\n\nAnd @Kiln (2), or @Kiln repair?');
  expect(sentTags(two.question, two.tags!).map(({ id, at }) => [id, two.question.slice(...at!)])).toEqual([['kiln', '@Kiln'], ['twin', '@Kiln (2)'], ['repair', '@Kiln repair']]);
  const many = Array.from({ length: 19 }, (_, n): BoxTag => ({ type: 'dataset', id: `r${n}` }));
  expect([withMore({ ...live, tags: [kiln, ...many] }, 'And @Kiln?', [kiln]), withMore({ ...live, tags: [kiln, ...many] }, 'And @Kiln repair?', [repair])].map(Boolean)).toEqual([true, false]);
  // The box named another model as the one that gets the messages of a tagged chat.
  const old: BoxTag = { type: 'chat', id: 'old', label: 'Old' };
  expect([withMore(live, 'See @Old', [old], { provider: 'x', model: 'm' }), withMore(live, 'See @Old', [old], { provider: 'y', model: 'm' }), withMore(live, 'Go on', [], { provider: 'y', model: 'm' })].map(Boolean)).toEqual([true, false, true]);
  // What a chat was opened about begins a question.
  expect(withMore(live, 'And this?', [{ type: 'record', id: 'twin' }])).toBeUndefined();
});

test('two items never share their words', () => {
  const twin: BoxTag = { type: 'record', id: 'twin' };
  expect(labelFor('  Kiln\n repair ', repair, [repair])).toBe('Kiln repair');
  expect(labelFor('Kiln repair', twin, [repair])).toBe('Kiln repair (2)');
  // A question that comes back keeps such a one above the box.
  expect(joinTags([repair], [{ ...twin, label: 'Kiln repair' }, repair])).toEqual([repair, twin]);
  expect(labelFor('Lang '.repeat(40), twin, []).length).toBeLessThanOrEqual(60);
});

test('names nobody can tell apart get a number, and letters nobody can see are no name', () => {
  // The i of the second is a Cyrillic letter.
  expect(lookAlike('Kiln repair', 'K\u0456ln repair')).toBe(true);
  expect(labelFor('K\u0456ln repair', { type: 'record', id: 'twin' }, [repair])).toBe('K\u0456ln repair (2)');
  expect(lookAlike('Kiln repair', 'Kiln repairs')).toBe(false);
  expect([tidyName('\u200b\u2063\u3164\u2800'), tidyName('Kiln\u202e repair\u200b'), tidyName('Kiln\u3164repair\n1')]).toEqual(['', 'Kiln repair', 'Kiln repair 1']);
  // What joins an emoji or the letters of a word stays, and nothing falls apart where something unseen was taken out.
  for (const name of ['\u{1F468}\u200D\u{1F469}\u200D\u{1F467} trip', '\u{1F469}\u{1F3FD}\u200D\u{1F52C}', '\u2764\uFE0F list', '1\uFE0F\u20E3 first', '\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645']) expect(tidyName(name)).toBe(name);
  expect([tidyName('co\u00ADoperate'), tidyName('Ki\u200Bln'), tidyName('\uFEFFKiln\u200D')]).toEqual(['cooperate', 'Kiln', 'Kiln']);
  expect(lookAlike('Kiln', 'Ki\u200Dln')).toBe(true);
});

test('the box says that earlier tags ended until all of them were chosen again', () => {
  const kiln: TagUsed = { type: 'record', id: 'kiln', title: 'Kiln', ended: true };
  const turn = (says: boolean, tags?: TagUsed[]) => ({ activity: { mode: 'standard' as const, steps: [], ...(says && { tagsEnded: true as const }) }, tags });
  const box = (...ids: string[]) => ids.map((id) => ({ tag: { type: 'record' as const, id } }));
  expect(tagsEnded([], [])).toBe(false);
  expect(tagsEnded([turn(false, [kiln])], [])).toBe(false);
  expect(tagsEnded([turn(false, [kiln]), turn(true)], box('other'))).toBe(true);
  expect(tagsEnded([turn(false, [kiln]), turn(true)], box('kiln'))).toBe(false);
  expect(tagsEnded([turn(false, [kiln]), turn(true, [{ ...kiln, id: 'plan' }])], box('kiln'))).toBe(true);
});

test('a name is looked up behind an @, not in an email address or a finished tag', () => {
  const at = (text: string, tags: BoxTag[] = []) => mentionAt(text, text.length, tags)?.query;
  expect([at('@'), at('Ask @ki'), at('(@Kiln rep'), at('Hỏi @bếp lò')]).toEqual(['', 'ki', 'Kiln rep', 'bếp lò']);
  expect([at('maple@ex'), at('@ '), at('@one\ntwo'), at('none'), at('@Kiln', [kiln]), at('@Kiln is', [kiln])]).toEqual(Array(6).fill(undefined));
});

test('copied words bring their tags along, the same words from elsewhere do not', () => {
  copyTags('Ask @Kiln now', 4, 9, [kiln]);
  expect(copiedTags('@Kiln')).toEqual([kiln]);
  expect(copiedTags('@Kiln repair')).toBeUndefined();
  copyTags('Ask @Kiln now', 0, 7, [kiln]);
  expect(copiedTags('Ask @Ki')).toBeUndefined();
});

test('a stored question gives its tags back to the box, and what was deleted without its words', () => {
  const used: TagUsed[] = [{ type: 'record', id: 'kiln', at: [4, 9], title: 'Kiln, mended', collectionId: 'plans' }, { type: 'record', at: [10, 14] }, { type: 'dataset', id: 'plans', title: 'Plans' }];
  expect(tagsBack('Ask @Kiln @Old', used)).toEqual([kiln, { type: 'record', id: 'deleted' }, { type: 'dataset', id: 'plans' }]);
  // Deleted for good while words about it wait: the name goes, the mark stays until the person takes it out.
  expect(withoutNames([kiln], ['kiln'], 'Ask @Kiln')).toEqual([{ type: 'record', id: 'kiln' }]);
  expect(withoutNames([kiln], ['kiln'], ' ')).toEqual([]);
});

const collections = [{ id: 'plans', kind: 'dataset', name: 'Plans', fields: [{ key: 'name', label: 'Name', type: 'text' }], createdAt: 1, updatedAt: 1, count: 2 },
  { id: 'crew', kind: 'contacts', name: 'Crew', fields: [{ key: 'name', label: 'Name', type: 'text' }], createdAt: 1, updatedAt: 1, count: 1 }];
const all = { records: [{ id: 'kiln', title: 'Kiln repair', collectionId: 'plans' }], files: [], people: [{ id: 'maple', title: 'Maple Oduya', collectionId: 'crew' }], chats: [{ id: 'here', title: 'This chat' }, { id: 'old', title: 'Old chat' }] };
const page = browserPage(async (url) => {
  const { pathname, searchParams } = new URL(String(url), 'http://localhost');
  if (pathname === '/api/collections') return Response.json(collections);
  if (pathname === '/api/find/tags') {
    const q = searchParams.get('q')!.toLowerCase();
    const fits = <T extends { title: string }>(list: T[]) => list.filter(({ title }) => title.toLowerCase().includes(q));
    return Response.json({ records: fits(all.records), files: [], people: fits(all.people), chats: fits(all.chats) });
  }
  return Response.json({ error: 'not_found' }, { status: 404 });
});
const doc = page.document as unknown as Document;
const root = () => doc.getElementById('root')!;
let stop: (() => Promise<void>) | undefined;
afterEach(async () => { await stop?.(); stop = undefined; });

async function box(scope?: ChatScope) {
  const [{ createRoot }, query, { ChatInput }, { I18nProvider }, typed] = await Promise.all([import('react-dom/client'), import('@tanstack/react-query'), import('../src/ui/components/chat-input'), import('../src/ui/i18n'), import('../src/ui/lib/typed-text')]);
  let now: { value: string; tags: BoxTag[] } = { value: '', tags: [] };
  let sent = 0;
  function Box() {
    const ref = useRef<HTMLTextAreaElement>(null);
    const [value, setValue] = useState('');
    const [tags, setTags] = useState<BoxTag[]>([]);
    now = { value, tags };
    return <ChatInput ref={ref} formId="f" value={value} room={2_000} files={[]} tags={tags} onTags={setTags} scope={scope} chat="here" followUp={false} onChange={setValue} onWrite={setValue} onNew={() => {}} onSend={() => { sent++; }} />;
  }
  const app = createRoot(root());
  app.render(<I18nProvider><query.QueryClientProvider client={new query.QueryClient()}><Box /></query.QueryClientProvider></I18nProvider>);
  stop = async () => { app.unmount(); await rest(); };
  await eventually(() => Boolean(root().querySelector('textarea')));
  const field = root().querySelector('textarea')!;
  // React takes this page for an old browser, and a page without a window has no caret.
  Object.assign(field, { attachEvent() {}, detachEvent() {}, focus() {}, selectionStart: 0, selectionEnd: 0,
    setSelectionRange(start: number, end: number) { Object.assign(field, { selectionStart: start, selectionEnd: end }); }, form: { requestSubmit: () => { sent++; } } });
  const send = (name: string, more: object = {}) => { const event = Object.assign(new page.Event(name, { bubbles: true, cancelable: true }), more); field.dispatchEvent(event as never); return event.defaultPrevented; };
  // This page has no typing of its own, so the box hears of it as React would tell it.
  const props = () => Object.entries(field).find(([key]) => key.startsWith('__reactProps'))![1] as unknown as { onChange(event: object): void };
  return {
    typed, now: () => now, sent: () => sent,
    write: async (value: string) => { Object.assign(field, { value, selectionStart: value.length, selectionEnd: value.length }); props().onChange({ target: field, currentTarget: field, nativeEvent: { inputType: 'insertText' } }); await eventually(() => now.value === value); await rest(); },
    key: async (key: string, more: object = {}) => { const taken = send('keydown', { key, keyCode: 1, ...more }); await rest(); return taken; },
    options: () => [...root().querySelectorAll('[role=option]')].map((each) => each.textContent),
    groups: () => [...root().querySelectorAll('[role=group] > p')].map((each) => each.textContent),
    marked: () => root().querySelector('[aria-selected=true]')?.textContent,
    field,
  };
}

test('@ offers records and datasets first, then people and earlier chats, and Enter or a click puts one in', async () => {
  const o = await box();
  await o.write('Ask @');
  await eventually(() => o.options().length === 5);
  expect(o.groups()).toEqual(['Records', 'Datasets', 'People', 'Earlier chats']);
  expect(o.options()).toEqual(['Kiln repairPlans', 'Plans', 'Crew', 'Maple OduyaCrew', 'Old chat']);
  expect(o.field.getAttribute('aria-activedescendant')).toBe(root().querySelector('[aria-selected=true]')!.id);
  await o.key('ArrowUp');
  expect(o.marked()).toBe('Old chat');
  await o.key('ArrowDown');
  expect(o.marked()).toBe('Kiln repairPlans');
  // Letters that are still being put together keep their keys.
  await o.key('Enter', { isComposing: true, keyCode: 229 });
  // Without events for that, React ends it with the next key.
  await o.key('Shift');
  expect(o.now().value).toBe('Ask @');
  expect(await o.key('Enter')).toBe(true);
  expect(o.now()).toEqual({ value: 'Ask @Kiln repair ', tags: [{ type: 'record', id: 'kiln', label: 'Kiln repair', dataset: 'plans' }] });
  expect([o.sent(), o.options()]).toEqual([0, []]);
  expect(o.typed.wasTyped('Ask @Kiln repair')).toBe(false);
  await o.write('Ask @Kiln repair and @map');
  await eventually(() => o.options().length === 1);
  root().querySelector('[role=option]')!.dispatchEvent(new page.Event('click', { bubbles: true }) as never);
  await eventually(() => o.now().value === 'Ask @Kiln repair and @Maple Oduya ');
  await o.key('Enter');
  expect(o.sent()).toBe(1);
}, 30_000);

test('Escape puts the menu away, an email address opens none, and a limited chat offers no other chat and names what is outside', async () => {
  const o = await box({ kind: 'collections', ids: ['crew'] });
  await o.write('Ask @');
  await eventually(() => o.options().length === 4);
  expect(o.groups()).not.toContain('Earlier chats');
  expect(o.options()).toEqual(['Kiln repairPlans · not in this chat', 'Plansnot in this chat', 'Crew', 'Maple OduyaCrew']);
  expect(await o.key('Escape')).toBe(true);
  expect(o.options()).toEqual([]);
  await o.write('Ask @k');
  expect(o.options()).toEqual([]);
  await o.write('Ask maple@k');
  expect(o.options()).toEqual([]);
  await o.write('Ask @nothing here');
  await rest(60);
  expect(o.options()).toEqual([]);
  await o.key('Enter');
  expect(o.sent()).toBe(1);
}, 30_000);

test('a sent message leads to what was tagged, also after a new name, and says what was deleted or went along in part', async () => {
  const [{ createRoot }, query, router, { QuestionText, SentTags, TagsLeft }, { I18nProvider }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/sent-tags'), import('../src/ui/i18n')]);
  const question = 'Is @Kiln done, or @Old *now*? [x](#lumen-tag-1-2-3-4-0)';
  const tags: TagUsed[] = [{ type: 'record', id: 'kiln', at: [3, 8], title: 'Kiln, mended', collectionId: 'plans', part: true }, { type: 'record', at: [18, 22] },
    { type: 'dataset', id: 'plans', title: 'Plans', sent: 20, total: 62 }, { type: 'chat', id: 'old', title: 'Old chat' }];
  const app = createRoot(root());
  const show = () => <><QuestionText question={question} text={question} tags={tags} /><SentTags question={question} tags={tags} /><TagsLeft tags={tags} /></>;
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component: show }), history: router.createMemoryHistory() });
  app.render(<I18nProvider><query.QueryClientProvider client={new query.QueryClient()}><router.RouterProvider router={routes as never} /></query.QueryClientProvider></I18nProvider>);
  stop = async () => { app.unmount(); await rest(); };
  await eventually(() => root().querySelectorAll('a.chat-tag').length === 3);
  const links = [...root().querySelectorAll('a.chat-tag')].map((link) => [link.textContent, decodeURIComponent(link.getAttribute('href')!)]);
  expect(links).toEqual([['@Kiln', '/c/plans?record=kiln'], ['Plans', '/c/plans'], ['Old chat', '/chat?thread=old']]);
  expect(root().querySelector('a.chat-tag')!.getAttribute('title')).toBe('Kiln, mended');
  expect(root().querySelector('.chat-tag[data-gone]')!.textContent).toBe('@Old (deleted)');
  const words = root().textContent!;
  for (const line of ['Only part of “Kiln, mended” fit', '20 of 62 records of “Plans” went along.']) expect(words).toContain(line);
}, 30_000);
