import { expect, test } from 'bun:test';
import { browserPage, eventually, rest } from './browser-page';

const asked: { prompt: string; pictures?: true }[] = [];
/** What was connected after the question about a folder that holds nearly everything of a person. */
const whole: { paths: string[]; whole?: true; pictures?: true }[] = [];
const page = browserPage(async (url, init) => {
  if (url.endsWith('/sources/pick')) asked.push(JSON.parse(String(init?.body)));
  else if (url.endsWith('/sources') && init?.method === 'POST') whole.push(JSON.parse(String(init.body)));
  return Response.json({ cancelled: false, sources: [], added: [], refused: [], already: 0, ...(url.endsWith('/pick') && { whole: [{ name: 'Documents', path: '/home/Documents' }] }) });
});
const SAID = 'Words in pictures and scanned PDFs are read too.', LATER = 'are read once you switch that on';

/** The box where folders are connected, on a computer like this. */
async function box(computer: { together: boolean; pictures: boolean }) {
  const [{ createRoot }, query, router, { SourceIntake }, { I18nProvider }, { sourcesQuery }, { answerWholeFolders }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/source-intake'), import('../src/ui/i18n'), import('../src/ui/mind-api'), import('../src/ui/lib/whole-folder'),
  ]);
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(sourcesQuery.queryKey, { sources: [], ...computer } as never);
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component: () => <SourceIntake /> }), history: router.createMemoryHistory() });
  const element = page.document.body.appendChild(page.document.createElement('div')) as unknown as HTMLElement;
  const root = createRoot(element);
  root.render(<I18nProvider><query.QueryClientProvider client={client}><router.RouterProvider router={routes as never} /></query.QueryClientProvider></I18nProvider>);
  const connect = () => [...element.querySelectorAll('button')].find((item) => item.textContent === 'Connect folder');
  try {
    await eventually(() => Boolean(connect()));
    const says = [SAID, LATER].map((words) => element.textContent!.includes(words)), before = [asked.length, whole.length] as const;
    connect()!.dispatchEvent(new page.Event('click', { bubbles: true, cancelable: true }));
    await eventually(() => asked.length > before[0]);
    await rest();
    await eventually(() => { answerWholeFolders(true); return whole.length > before[1]; });
    const { prompt, pictures } = asked.at(-1)!;
    return { says, window: prompt.includes(SAID), pictures, whole: whole.at(-1) };
  } finally { root.unmount(); await rest(); client.clear(); element.remove(); }
}

test('a folder is connected with its pictures only where the window that chose it said so, also after the question about a whole folder', async () => {
  const documents = { paths: ['/home/Documents'], whole: true as const };
  expect(await box({ together: true, pictures: true })).toEqual({ says: [true, false], window: true, pictures: true, whole: { ...documents, pictures: true } });
  // This window has one line, too short to say it, so the box says that the folder starts without.
  expect(await box({ together: false, pictures: true })).toEqual({ says: [false, true], window: false, pictures: undefined, whole: documents });
  expect(await box({ together: true, pictures: false })).toEqual({ says: [false, false], window: false, pictures: undefined, whole: documents });
});
