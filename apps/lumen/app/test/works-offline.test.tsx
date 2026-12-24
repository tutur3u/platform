import { afterEach, beforeEach, expect, test } from 'bun:test';
import { browserPage, eventually, rest } from './browser-page';

/** What the page asked Lumen for, and what Lumen says. */
let asked: string[] = [];
let answers: Record<string, () => Response> = {};
const page = browserPage(async (url, init) => {
  const line = `${init?.method ?? 'GET'} ${url}`;
  asked.push(line);
  return answers[line]?.() ?? Response.json({ error: 'not_found' }, { status: 404 });
});

const load = async () => {
  const [query, { createQueryClient }, { api, ApiError }, { workQuery }] = await Promise.all([
    import('@tanstack/react-query'), import('../src/ui/query-client'), import('../src/ui/api'), import('../src/ui/work-api'),
  ]);
  return { query, createQueryClient, api, ApiError, workQuery };
};
const network = async (on: boolean) => (await load()).query.onlineManager.setOnline(on);
beforeEach(async () => { asked = []; answers = {}; await network(true); });
afterEach(() => network(true));

test('without a network the work line still changes, and another page still gets its data', async () => {
  const { query, createQueryClient, api, workQuery } = await load();
  const client = createQueryClient();
  client.mount();
  const work = (id: string) => () => Response.json({ jobs: [{ id, kind: 'questions', state: 'waiting', why: 'limit' }], files: { read: 1, unread: 0 } });
  answers['GET /api/work'] = work('before');
  answers['GET /api/records/mill'] = () => Response.json({ title: 'Mill' });
  let shown: string | undefined;
  const stop = new query.QueryObserver(client, { ...workQuery, refetchInterval: 20 }).subscribe(({ data }) => { shown = data?.jobs[0]?.id; });
  try {
    await eventually(() => shown === 'before');
    await network(false);
    answers['GET /api/work'] = work('after');
    await eventually(() => shown === 'after');
    expect(await client.fetchQuery({ queryKey: ['record', 'mill'], queryFn: () => api<{ title: string }>('/api/records/mill') })).toEqual({ title: 'Mill' });
  } finally { stop(); client.unmount(); client.clear(); }
});

test('a save works without a network, and a press that fails says so at once and never runs later by itself', async () => {
  const [{ createRoot }, { useEffect }] = await Promise.all([import('react-dom/client'), import('react')]);
  const { query, createQueryClient, ApiError } = await load();
  const { useSaveSettings } = await import('../src/ui/settings-api');
  const client = createQueryClient();
  let save!: ReturnType<typeof useSaveSettings>;
  function Page() { const found = useSaveSettings(); useEffect(() => { save = found; }); return <p>{found.status}</p>; }
  const element = page.document.body.appendChild(page.document.createElement('div')) as unknown as HTMLElement;
  const app = createRoot(element);
  app.render(<query.QueryClientProvider client={client}><Page /></query.QueryClientProvider>);
  const saves = () => asked.filter((line) => line === 'PUT /api/settings').length;
  try {
    await eventually(() => element.textContent === 'idle');
    await network(false);
    answers['PUT /api/settings'] = () => Response.json({ values: { 'ui.density': 'compact' } });
    expect(await save.mutateAsync({ 'ui.density': 'compact' } as never)).toMatchObject({ values: { 'ui.density': 'compact' } });
    expect(client.getQueryData(['settings'])).toMatchObject({ values: { 'ui.density': 'compact' } });
    // Lumen was asked and could not do it, because it needs the network for that.
    answers['PUT /api/settings'] = () => Response.json({ error: 'provider_unavailable' }, { status: 503 });
    const failed = await save.mutateAsync({} as never).catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(ApiError);
    expect((failed as InstanceType<typeof ApiError>).code).toBe('provider_unavailable');
    await eventually(() => element.textContent === 'error');
    await network(true);
    await rest(100);
    expect(saves()).toBe(2);
  } finally { app.unmount(); await rest(); client.clear(); element.remove(); }
});

test('with the network back, what is shown is asked for once, and only when it is old, as before', async () => {
  const { query, createQueryClient, api } = await load();
  const client = createQueryClient();
  client.mount();
  answers['GET /api/old'] = answers['GET /api/new'] = () => Response.json({});
  const watch = (name: string, staleTime?: number) => new query.QueryObserver(client, { queryKey: [name], queryFn: () => api(`/api/${name}`), ...(staleTime !== undefined && { staleTime }) }).subscribe(() => {});
  const stop = [watch('old', 0), watch('new')];
  try {
    await eventually(() => asked.length === 2);
    await rest();
    await network(false);
    await rest(100);
    expect(asked).toHaveLength(2);
    await network(true);
    await rest(100);
    expect(asked.slice(2)).toEqual(['GET /api/old']);
  } finally { for (const end of stop) end(); client.unmount(); client.clear(); }
});
