import { expect, test } from 'bun:test';
import type { ChatTurn } from '../src/chat/types';
import type { PageUsed } from '../src/chat-page/types';
import { browserPage } from './browser-page';

browserPage();
const record = (id: string, title: string) => ({ id, title, collectionId: 'default-notes' });
const turn = (more: Partial<ChatTurn>): ChatTurn => ({ id: 'turn', question: 'Which tree is oldest?', answer: 'The willow.', provider: 'google', model: 'gemini-helium', sources: [], createdAt: 1_000, ...more });
const page = (more: Partial<PageUsed>): PageUsed => ({ kind: 'dataset', dataset: 'default-notes', records: [record('a', 'Willow')], deleted: 0, total: 1, ...more });

async function foot() {
  const [{ renderToStaticMarkup }, query, { AnswerFoot }, { I18nProvider }, { TooltipProvider }] = await Promise.all([
    import('react-dom/server'), import('@tanstack/react-query'), import('../src/ui/components/answer-foot'), import('../src/ui/i18n'), import('@tuturuuu/ui/tooltip'),
  ]);
  return (more: Partial<ChatTurn>, cards?: number) => {
    const none = () => {};
    const html = renderToStaticMarkup(<I18nProvider><query.QueryClientProvider client={new query.QueryClient()}><TooltipProvider>
      <AnswerFoot turn={turn(more)} sources={more.sources ?? []} cards={cards} threadId="chat" compact={false} fresh={false} disabled={false} canRetry citation={() => undefined} onReply={none} onPlan={none}
        actions={{ hold: none, reply: none, edit: none, retry: none, save: none, open: none, jump: none, draft: none }} />
    </TooltipProvider></query.QueryClientProvider></I18nProvider>);
    return {
      buttons: [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map(([, tag, inside]) => /aria-label="([^"]*)"/.exec(tag!)?.[1] ?? inside!.split(/<[^>]*>/).join('')),
      left: /class="answer-left".*?<span>(.*?)<\/span>/.exec(html)?.[1],
    };
  };
}

test('an answer ends in one quiet row, whatever it used', async () => {
  const show = await foot();
  const sources = Array.from({ length: 20 }, (_, index) => ({ ...record(`${index}`, `Tree ${index}`), linked: false }));
  expect(show({ sources })).toEqual({ buttons: ['20 sources', 'Copy answer', 'Reply', 'More for this answer'], left: undefined });
  expect(show({ sources: sources.slice(0, 1) }).buttons[0]).toBe('1 source');
  // What stands as a card above the row is not counted again, and nothing is said when that is all.
  expect(show({ sources: sources.slice(0, 8) }, 3).buttons[0]).toBe('5 more sources');
  expect(show({ sources: sources.slice(0, 3) }, 2).buttons[0]).toBe('1 more source');
  expect(show({ sources: sources.slice(0, 3) }, 3).buttons).toEqual(['Copy answer', 'Reply', 'More for this answer']);
  expect(show({ sources: sources.slice(0, 3), page: page({}) }, 3).buttons[0]).toBe('What was used');
  expect(show({}).buttons).toEqual(['Copy answer', 'Reply', 'More for this answer']);
  // The page alone, with nothing kept from it, needs no line of its own.
  expect(show({ page: page({}) })).toEqual({ buttons: ['What was used', 'Copy answer', 'Reply', 'More for this answer'], left: undefined });
  // So does an answer that used only older chats.
  expect(show({ olderChats: [{ id: 'old', title: 'Orchard plans' }] })).toEqual({ buttons: ['What was used', 'Copy answer', 'Reply', 'More for this answer'], left: undefined });
}, 60_000);

test('whatever was left out is said without opening anything', async () => {
  const show = await foot();
  const left = (more: Partial<ChatTurn>) => {
    const shown = show(more);
    // The words are a button to the list that says it in full, and that list has its own button as well.
    expect(shown.buttons).toEqual([shown.left!, 'What was used', 'Copy answer', 'Reply', 'More for this answer']);
    return shown.left;
  };
  const facts = (count: number) => ({ activity: { mode: 'standard' as const, steps: [{ kind: 'facts' as const, elapsedMs: 1, count }] } });
  expect(left({ leftOut: { organizations: [record('o', 'Harbour Club')], records: [] } })).toBe('Left out: records about Harbour Club');
  expect(left({ leftOut: { organizations: [record('o', 'Harbour Club'), record('p', 'Rowing')], records: [] }, ...facts(3) }))
    .toBe('Left out: records about Harbour Club and 1 more · some facts of 3 records');
  // The organization was deleted since. That something was kept out is still true.
  expect(left({ leftOut: { organizations: [], records: [record('r', 'Boats')] } })).toBe('Left out: records about another organization');
  expect(left(facts(1))).toBe('Left out: some facts of 1 record');
  expect(left({ page: page({ skipped: 'off' }) })).toBe('Left out: the page you were on');
  expect(left({ page: page({ records: [], total: 4 }) })).toBe('Left out: the page you were on');
  expect(left({ page: page({ left: { gone: 1, scope: 2 }, cut: true }) })).toBe('Left out: 3 records of the page · the end of a long search text');
  const cut = [{ ...record('h', 'Handbook'), share: { read: 20_000, total: 85_000 } }];
  expect(left({ cut })).toBe('Left out: the rest of 1 long file');
  expect(left({ cut: [...cut, { ...record('i', 'Minutes'), share: { read: 20_000, total: null } }] })).toBe('Left out: the rest of 2 long files');
  // An empty calendar has nothing that could be left out.
  expect(show({ page: page({ kind: 'calendar', records: [], total: 0 }) }).left).toBeUndefined();
}, 60_000);

test('the list names whose records were not used, and each name is a button', async () => {
  const [{ renderToStaticMarkup }, { FactsLeftOut, LeftOut }, { I18nProvider }] = await Promise.all([
    import('react-dom/server'), import('../src/ui/components/chat-sources'), import('../src/ui/i18n'),
  ]);
  const value = { organizations: [record('o1', 'Fernlight Studio')], records: [record('r1', 'Museum exhibition'), record('r2', '')] };
  const html = renderToStaticMarkup(<I18nProvider><LeftOut value={value} onOpen={() => {}} /></I18nProvider>);
  expect(html.split(/<[^>]*>/).join('')).toBe('Left out: records about Fernlight Studio. Closest: Museum exhibition, Untitled.');
  expect([...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(([, name]) => name)).toEqual(['Fernlight Studio', 'Museum exhibition', 'Untitled']);
  expect(renderToStaticMarkup(<I18nProvider><FactsLeftOut count={4} /></I18nProvider>).split(/<[^>]*>/).join('')).toBe('Left out: some facts of 4 records.');
}, 60_000);
