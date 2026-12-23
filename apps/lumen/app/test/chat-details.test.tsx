import { expect, test } from 'bun:test';
import { browserPage, eventually, rest } from './browser-page';

const page = browserPage();

test('opening one preview closes the one before it', async () => {
  const [{ createRoot }, { useOneAtATime }] = await Promise.all([import('react-dom/client'), import('../src/ui/lib/one-at-a-time')]);
  const set: Record<string, (open: boolean) => void> = {};
  function Preview({ name }: { name: string }) {
    const { open, onOpenChange } = useOneAtATime();
    set[name] = onOpenChange;
    return <p>{open ? name : ''}</p>;
  }
  const element = page.document.getElementById('root')!;
  const app = createRoot(element as unknown as Element);
  app.render(<><Preview name="source" /><Preview name="details" /></>);
  try {
    await eventually(() => Boolean(set.details));
    set.source!(true);
    await eventually(() => element.textContent === 'source');
    set.details!(true);
    await eventually(() => element.textContent === 'details');
    // The closed one says so late: the open one stays.
    set.source!(false);
    await rest();
    expect(element.textContent).toBe('details');
    set.details!(false);
    await eventually(() => element.textContent === '');
  } finally {
    app.unmount();
    await rest();
  }
}, 60_000);

test('dates and amounts in a table stay on one line, longer text wraps', async () => {
  const [{ renderToStaticMarkup }, { default: MarkdownRenderer }, { I18nProvider }] = await Promise.all([
    import('react-dom/server'), import('../src/ui/components/markdown-renderer'), import('../src/ui/i18n'),
  ]);
  const text = '| Task | Due | Budget | Status |\n|---|---|---|---|\n| Caterer | 2027-02-10 | **1.200** USD | waiting for a head count of the 40 people who come |';
  const html = renderToStaticMarkup(<I18nProvider><MarkdownRenderer text={text} /></I18nProvider>);
  const cells = [...html.matchAll(/<td([^>]*)>/g)].map(([, attributes]) => attributes!.includes('whitespace-nowrap'));
  expect(cells).toEqual([false, true, true, false]);
}, 60_000);
