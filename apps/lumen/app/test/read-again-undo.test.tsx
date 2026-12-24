import { expect, test } from 'bun:test';
import { browserPage, eventually, rest } from './browser-page';

interface Notice { id: string | number; title?: unknown; description?: unknown; action?: { label: string; onClick: () => void }; cancel?: { label: string; onClick: () => void } }
const undo = [{ record: 'letter', version: 1, expect: 2 }, { record: 'hall', version: 3, expect: 4 }];
const calls: { path: string; body: unknown }[] = [];
const page = browserPage(async (url, init) => {
  const path = String(url).slice(String(url).indexOf('/api/'));
  if (!path.startsWith('/api/read-again') || init?.method !== 'POST') return Response.json({ error: 'not_found' }, { status: 404 });
  calls.push({ path, body: JSON.parse(String(init.body)) });
  if (path === '/api/read-again') return Response.json({ read: 2, more: 0, undo, left: [{ name: 'c.docx', why: 'edited' }, { name: 'd.pdf', why: 'cloud' }] });
  if (path === '/api/read-again/undo/look') return Response.json({ asks: true });
  return Response.json({ back: 2, lost: 0 });
});

test('after a no, Undo of files that were read again is offered again, and a later yes puts them back', async () => {
  const [{ createRoot }, query, { useReadAgain }, { I18nProvider }, { toast }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('../src/ui/read-again-api'), import('../src/ui/i18n'), import('@tuturuuu/ui/sonner'),
  ]);
  const notices = () => toast.getToasts() as Notice[];
  const find = (title: string) => notices().find((each) => each.title === title);
  // A press on either button also closes the notice, as on the page.
  const press = (notice: Notice, button: 'action' | 'cancel') => { notice[button]!.onClick(); toast.dismiss(notice.id); };
  function Line() {
    const { run } = useReadAgain();
    return <button type="button" onClick={() => run()}>Read</button>;
  }
  for (const [language, words] of [
    ['en', { done: 'Files read again: 2', left: 'Left as they are: 1. Only in iCloud, so not opened: 1.', ask: 'This older text was partly hidden', undo: 'Undo', kept: 'Nothing was put back.' }],
    ['vi', { done: 'Số tệp đã đọc lại: 2', left: 'Giữ nguyên: 1. Chỉ có trong iCloud nên chưa mở: 1.', ask: 'Văn bản cũ này bị ẩn một phần', undo: 'Hoàn tác', kept: 'Chưa có gì được đưa lại.' }],
  ] as const) {
    Object.defineProperty(navigator, 'language', { value: language, configurable: true });
    calls.length = 0;
    for (const { id } of notices()) toast.dismiss(id);
    const client = new query.QueryClient({ defaultOptions: { queries: { retry: false } } });
    const element = page.document.getElementById('root')!;
    const app = createRoot(element as unknown as Element);
    app.render(<I18nProvider><query.QueryClientProvider client={client}><Line /></query.QueryClientProvider></I18nProvider>);
    const question = () => notices().find(({ title }) => String(title).startsWith(words.ask));
    const back = () => calls.filter(({ path }) => path.startsWith('/api/read-again/undo') && !path.endsWith('/look'));
    try {
      await eventually(() => Boolean(element.querySelector('button')));
      element.querySelector('button')!.click();
      await eventually(() => Boolean(find(words.done)));
      expect(find(words.done)!.description).toBe(words.left);
      // As often as the person says no.
      for (let no = 0; no < 2; no++) {
        press(find(words.done)!, 'action');
        await eventually(() => Boolean(question()));
        expect(find(words.done)).toBeUndefined();
        press(question()!, 'cancel');
        await eventually(() => Boolean(find(words.done)));
        expect(find(words.done)).toMatchObject({ description: words.kept, action: { label: words.undo } });
        expect(notices()).toHaveLength(1);
        expect(back()).toEqual([]);
      }
      press(find(words.done)!, 'action');
      await eventually(() => Boolean(question()));
      press(question()!, 'action');
      await eventually(() => back().length > 0);
      await rest();
      expect(back()).toEqual([{ path: '/api/read-again/undo?hidden=yes', body: { items: undo } }]);
      expect(find(words.done)).toBeUndefined();
    } finally {
      app.unmount(); await rest(); client.clear();
      for (const { id } of notices()) toast.dismiss(id);
    }
  }
}, 60_000);
